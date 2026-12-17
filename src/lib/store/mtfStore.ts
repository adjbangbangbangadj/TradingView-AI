'use client';

import { create } from 'zustand';
import { fetchMarketKlines } from '../market/client';
import { fetchMtfSnapshot, mtfCacheKey, type MtfSnapshot } from '../market/mtf';
import { useDataSourceStore } from './dataSourceStore';
import { useMarketStore } from './marketStore';
import type { Candle } from '../types';

const MTF_TTL_MS = 60_000;

interface MtfState {
  snapshot: MtfSnapshot | null;
  loading: boolean;
  cache: Record<string, MtfSnapshot>;
  refresh: (opts?: { force?: boolean; activeCandles?: readonly Candle[] }) => Promise<MtfSnapshot | null>;
  clear: () => void;
}

let activeAbort: AbortController | null = null;

export const useMtfStore = create<MtfState>((set, get) => ({
  snapshot: null,
  loading: false,
  cache: {},

  refresh: async (opts) => {
    const { market, symbol, timeframe } = useMarketStore.getState();
    const src = useDataSourceStore.getState().getSourceForMarket(market);
    const key = mtfCacheKey(market, symbol, src.provider);

    const cached = get().cache[key];
    if (!opts?.force && cached && Date.now() - cached.fetchedAt < MTF_TTL_MS) {
      set({ snapshot: cached, loading: false });
      return cached;
    }

    activeAbort?.abort();
    const ac = new AbortController();
    activeAbort = ac;

    set({ loading: true });
    try {
      const snap = await fetchMtfSnapshot({
        market,
        symbol,
        provider: src.provider,
        activeTimeframe: timeframe,
        activeCandles: opts?.activeCandles,
        fetchKlines: (tf) =>
          fetchMarketKlines({
            market,
            provider: src.provider,
            symbol,
            timeframe: tf,
            limit: 120,
            apiKey: src.apiKey,
            apiSecret: src.apiSecret,
            customBaseUrl: src.customBaseUrl,
            signal: ac.signal,
          }),
      });

      // Discard if user already switched symbol/market while MTF was in flight
      const cur = useMarketStore.getState();
      const curSrc = useDataSourceStore.getState().getSourceForMarket(cur.market);
      if (mtfCacheKey(cur.market, cur.symbol, curSrc.provider) !== key || ac.signal.aborted) {
        return null;
      }

      set((s) => ({
        snapshot: snap,
        loading: false,
        cache: { ...s.cache, [key]: snap },
      }));
      return snap;
    } catch {
      if (!ac.signal.aborted) set({ loading: false });
      return null;
    }
  },

  clear: () => {
    activeAbort?.abort();
    activeAbort = null;
    set({ snapshot: null, loading: false });
  },
}));
