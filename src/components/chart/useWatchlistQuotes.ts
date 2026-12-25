'use client';

import { useEffect, useState, type RefObject } from 'react';
import { isSpotMetal } from '@/lib/market/catalog';
import { fetchMarketKlines, fetchMarketTicker, type MarketRequestOptions } from '@/lib/market/client';
import type { TickerSnapshot } from '@/lib/market/adapter';
import type { Instrument } from '@/lib/market/watchlist';
import { useDataSourceStore } from '@/lib/store/dataSourceStore';

async function loadPreview(request: Omit<MarketRequestOptions, 'timeframe'>): Promise<TickerSnapshot | null> {
  const snapshot = await fetchMarketTicker(request);
  if (snapshot || request.signal?.aborted || request.market !== 'commodity' || !isSpotMetal(request.symbol)) return snapshot;
  // Keep the same feed when the daily endpoint is unavailable. A minute bar
  // gives a last price but cannot establish yesterday's close.
  try {
    const bars = await fetchMarketKlines({ ...request, timeframe: '1m', limit: 2 });
    const last = bars.at(-1);
    return last ? { lastPrice: last.close, priceChangePercent: null } : null;
  } catch { return null; }
}

// The chart owns the only live stream. Sample just the visible rows, at most
// two at a time, leaving connections free for candles and timeframe switches.
export function useWatchlistQuotes(container: RefObject<HTMLDivElement | null>, rows: Instrument[],
  active: Instrument, enabled: boolean) {
  const version = useDataSourceStore(s => s.configVersion);
  const [cache, setCache] = useState<Record<string, TickerSnapshot | null>>({});
  const [visited, setVisited] = useState<string[]>([]);
  useEffect(() => {
    if (active.market === 'mt5') {
      setVisited(v => v.includes(active.key) ? v : [...v, active.key]);
    }
  }, [active]);

  useEffect(() => {
    const root = container.current;
    if (!root || !enabled) return;
    const controller = new AbortController();
    const visible = new Set<string>();
    const pending = new Set<string>();
    const due = new Map<string, number>();
    const { signal } = controller;
    function update() {
      if (document.hidden || signal.aborted) return;
      for (const row of rows) {
        if (pending.size >= 2) return;
        const { key, symbol, market } = row;
        if (!visible.has(key) || key === active.key || pending.has(key) || (due.get(key) ?? 0) > Date.now()) continue;
        // A first MT5 lookup can launch a terminal or change its Market Watch list.
        if (market === 'mt5' && !visited.includes(key)) continue;
        pending.add(key);
        const src = useDataSourceStore.getState().getSourceForMarket(market);
        void loadPreview({ ...src, market, symbol, signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]) })
          .catch(() => null)
          .then(snapshot => {
            if (signal.aborted) return;
            setCache(old => ({ ...old, [version + ':' + key]: snapshot }));
          })
          .finally(() => {
            if (signal.aborted) return;
            due.set(key, Date.now() + 15000);
            pending.delete(key);
            update();
          });
      }
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.instrument!;
        if (entry.isIntersecting) visible.add(key);
        else visible.delete(key);
      }
    }, { root });
    root.querySelectorAll('[data-instrument]').forEach(el => observer.observe(el));
    const timer = setInterval(update, 500);
    return () => {
      controller.abort();
      observer.disconnect();
      clearInterval(timer);
    };
  }, [active, rows, enabled, version, visited, container]);
  return (key: string) => cache[version + ':' + key];
}
