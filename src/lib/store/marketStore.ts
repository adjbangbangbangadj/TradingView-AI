'use client';

import { create } from 'zustand';
import { getDisplayNameForSymbol, isTimeframeSupported, MARKET_META } from '../market/catalog';
import type { ConnStatus, MarketType, SymbolId, Timeframe } from '../types';

interface MarketState {
  market: MarketType;
  symbol: SymbolId;
  displayName: string | undefined;
  timeframe: Timeframe;
  connStatus: ConnStatus;
  lastPrice: number | null;
  priceChange24hPct: number | null;
  errorMessage: string | null;
  setMarket: (market: MarketType) => void;
  setSymbol: (symbol: SymbolId, displayName?: string) => void;
  setDisplayName: (name: string | undefined) => void;
  setTimeframe: (timeframe: Timeframe) => void;
  setConnStatus: (status: ConnStatus) => void;
  setLastPrice: (price: number | null) => void;
  setPriceChange24hPct: (pct: number | null) => void;
  setErrorMessage: (msg: string | null) => void;
}

export const useMarketStore = create<MarketState>((set) => ({
  market: 'crypto',
  symbol: 'BTCUSDT',
  displayName: 'Bitcoin / USDT',
  timeframe: '15m',
  connStatus: 'connecting',
  lastPrice: null,
  priceChange24hPct: null,
  errorMessage: null,

  setMarket: (market) =>
    set((s) => {
      if (s.market === market) return s;
      const meta = MARKET_META[market];
      const nextTf: Timeframe = isTimeframeSupported(market, s.timeframe) ? s.timeframe : '1d';
      return {
        market,
        symbol: meta.defaultSymbol,
        displayName: getDisplayNameForSymbol(market, meta.defaultSymbol),
        timeframe: nextTf,
        connStatus: 'connecting',
        lastPrice: null,
        priceChange24hPct: null,
        errorMessage: null,
      };
    }),

  setSymbol: (symbol, displayName) =>
    set((s) => ({
      symbol,
      displayName: displayName ?? getDisplayNameForSymbol(s.market, symbol),
      lastPrice: null,
      priceChange24hPct: null,
      errorMessage: null,
    })),

  setDisplayName: (displayName) => set({ displayName }),

  setTimeframe: (timeframe) =>
    set((s) => {
      if (!isTimeframeSupported(s.market, timeframe)) return s;
      return { timeframe, errorMessage: null };
    }),

  setConnStatus: (connStatus) => set({ connStatus }),
  setLastPrice: (lastPrice) => set({ lastPrice }),
  setPriceChange24hPct: (priceChange24hPct) => set({ priceChange24hPct }),
  setErrorMessage: (errorMessage) => set({ errorMessage }),
}));
