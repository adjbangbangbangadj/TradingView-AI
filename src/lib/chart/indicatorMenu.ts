import type { IndicatorName } from './controller';

export type IndicatorGroup = 'main' | 'pane' | 'drawing' | 'custom';
export type IndicatorFilter = 'all' | 'favorites' | 'active' | IndicatorGroup;
export type StandardStudy = { name: IndicatorName };
export interface MenuItem {
  id: string;
  title: string;
  group: IndicatorGroup;
  keywords: string;
  standard?: StandardStudy;
}

export const indicators: MenuItem[] = [
  { id: 'FVG', title: '公允价值缺口', group: 'main', keywords: 'fair value gap 缺口 失衡 回补' },
  { id: 'VWAP', title: '成交量加权均价', group: 'main', keywords: 'volume weighted average price 均价 成交量加权平均价' },
  { id: 'EMA', title: '指数移动平均线', group: 'main', keywords: 'exponential moving average 指数均线 均线', standard: { name: 'EMA' } },
  { id: 'MA', title: '简单移动平均线', group: 'main', keywords: 'simple moving average SMA 均线', standard: { name: 'MA' } },
  { id: 'BOLL', title: '布林带', group: 'main', keywords: 'bollinger bands BB 布林线', standard: { name: 'BOLL' } },
  { id: 'VOL', title: '成交量', group: 'pane', keywords: 'volume 交易量 量能', standard: { name: 'VOL' } },
  { id: 'RSI', title: '相对强弱指数', group: 'pane', keywords: 'relative strength index 强弱指标', standard: { name: 'RSI' } },
  { id: 'MACD', title: '平滑异同移动平均线', group: 'pane', keywords: 'moving average convergence divergence 指数平滑异同 均线', standard: { name: 'MACD' } },
  { id: 'TP', title: '盈亏比目标位', group: 'drawing', keywords: 'risk reward 止盈 止损 TP1 TP1max TP2 TP2max 1.618 1.88 2R 2.618 2.88 3R' },
];

export const favoritesKey = 'ai-chart-studio:indicator-favorites:v1';

export function readFavorites(input: string | null): string[] {
  try {
    const data: unknown = JSON.parse(input ?? '[]');
    if (!Array.isArray(data)) return [];
    return [...new Set(data.filter((v): v is string => typeof v === 'string' && v.length > 0))];
  } catch {
    return [];
  }
}

export function matchesIndicator(item: MenuItem, query: string) {
  const compact = (text: string) => text.toLowerCase().replace(/[\s_-]/g, '');
  const haystack = [item.id, item.title, item.keywords].map(compact);
  return query.trim().split(/\s+/).every(term => haystack.some(value => value.includes(compact(term))));
}

export function filterIndicators(items: MenuItem[], filter: IndicatorFilter, query: string,
  saved: ReadonlySet<string>, enabled: ReadonlySet<string>) {
  const result = items.filter(item => {
    if (filter === 'favorites' && !saved.has(item.id)) return false;
    if (filter === 'active' && !enabled.has(item.id)) return false;
    if (filter !== 'all' && filter !== 'active' && filter !== 'favorites' && item.group !== filter) return false;
    return matchesIndicator(item, query);
  });
  const code = query.trim().toUpperCase();
  if (code) result.sort((a, b) => Number(b.id === code) - Number(a.id === code));
  return result;
}

export function toggleSaved(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter(key => key !== id) : [...ids, id];
}
