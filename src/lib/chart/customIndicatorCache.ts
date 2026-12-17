import type {
  IndicatorFigure,
  IndicatorTemplate,
  KLineData,
} from 'klinecharts';
import type { CustomIndicatorDef, CustomIndicatorSeriesMap } from '../sandbox/types';

export const CUSTOM_INDICATOR_PREFIX = 'CUSTOM_';

const DEFAULT_PALETTE = ['#38bdf8', '#f59e0b', '#a855f7', '#22c55e', '#f43f5e'] as const;

const seriesCache = new Map<string, CustomIndicatorSeriesMap>();
const revisionMap = new Map<string, number>();

export function toChartIndicatorName(id: string): string {
  const safe = id.replace(/[^a-zA-Z0-9_]/g, '_');
  return `${CUSTOM_INDICATOR_PREFIX}${safe}`;
}

export function setCustomIndicatorSeries(id: string, seriesByTs: CustomIndicatorSeriesMap): number {
  seriesCache.set(id, seriesByTs);
  const nextRev = (revisionMap.get(id) ?? 0) + 1;
  revisionMap.set(id, nextRev);
  return nextRev;
}

export function getCustomIndicatorRevision(id: string): number {
  return revisionMap.get(id) ?? 0;
}

export function getCustomIndicatorSeries(id: string): CustomIndicatorSeriesMap | undefined {
  return seriesCache.get(id);
}

export function deleteCustomIndicatorSeries(id: string): void {
  seriesCache.delete(id);
  revisionMap.delete(id);
}

export function clearAllCustomIndicatorSeries(): void {
  seriesCache.clear();
  revisionMap.clear();
}

/**
 * Pure O(1) per-bar timestamp lookup invoked synchronously inside klinecharts calc().
 * NEVER executes user/AI script code on the main thread.
 */
export function lookupCustomIndicatorSeries(
  id: string,
  dataList: readonly Pick<KLineData, 'timestamp'>[],
): Record<string, number | undefined>[] {
  const map = seriesCache.get(id);
  if (!map) return dataList.map(() => ({}));
  return dataList.map((bar) => {
    const entry = map[bar.timestamp];
    if (!entry) return {};
    const out: Record<string, number | undefined> = {};
    for (const [k, v] of Object.entries(entry)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[k] = v;
      }
    }
    return out;
  });
}

export interface CustomIndicatorExtend {
  rev?: number;
}

/**
 * Build a klinecharts v10.1.1 IndicatorTemplate backed by the Worker-to-Cache lookup map.
 */
export function buildCustomIndicatorTemplate(
  def: CustomIndicatorDef,
): IndicatorTemplate<Record<string, number | undefined>, unknown, CustomIndicatorExtend> {
  const chartName = toChartIndicatorName(def.id);
  const figures: IndicatorFigure<Record<string, number | undefined>>[] = def.figures.map(
    (fig, idx) => {
      const color = fig.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length]!;
      const title = fig.title.endsWith(' ') || fig.title.endsWith(':') ? fig.title : `${fig.title}: `;
      if (fig.type === 'bar') {
        const base = fig.baseValue ?? 0;
        return {
          key: fig.key,
          title,
          type: 'bar',
          baseValue: base,
          styles: ({ data }) => {
            const val = data.current?.[fig.key];
            if (typeof val === 'number' && !fig.color) {
              return { color: val >= base ? '#26a69a' : '#ef5350', style: 'fill' };
            }
            return { color, style: 'fill' };
          },
        };
      }
      if (fig.type === 'circle') {
        return {
          key: fig.key,
          title,
          type: 'circle',
          styles: () => ({ color, style: 'fill' }),
        };
      }
      return {
        key: fig.key,
        title,
        type: 'line',
        styles: () => ({ color, size: 1.5, style: 'solid' }),
      };
    },
  );

  return {
    name: chartName,
    shortName: def.shortName || def.name.slice(0, 10),
    series: def.pane === 'main' ? 'price' : 'normal',
    precision: 2,
    figures,
    shouldUpdate: (prev, current) => {
      const prevRev = prev.extendData?.rev ?? 0;
      const currRev = current.extendData?.rev ?? 0;
      if (prevRev !== currRev) return { calc: true, draw: true };
      return (
        JSON.stringify(prev.figures) !== JSON.stringify(current.figures) ||
        prev.shortName !== current.shortName ||
        prev.visible !== current.visible
      );
    },
    calc: (dataList) => lookupCustomIndicatorSeries(def.id, dataList),
  };
}

/**
 * Register or re-register the klinecharts indicator template for a custom indicator definition
 * using the caller-provided client-only `registerIndicator` function (keeps this module SSR-safe).
 */
export function registerCustomChartIndicator(
  def: CustomIndicatorDef,
  registerFn: (
    template: IndicatorTemplate<Record<string, number | undefined>, unknown, CustomIndicatorExtend>,
  ) => void,
): string {
  const template = buildCustomIndicatorTemplate(def);
  registerFn(template);
  return template.name;
}
