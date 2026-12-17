'use client';

import { create } from 'zustand';
import type { ConnStatus, SymbolId, Timeframe } from '../types';

interface MarketState {
  symbol: SymbolId;
  timeframe: Timeframe;
  connStatus: ConnStatus;
  lastPrice: number | null;
  priceChange24hPct: number | null;
  errorMessage: string | null;
  setSymbol: (symbol: SymbolId) => void;
  setTimeframe: (timeframe: Timeframe) => void;
  setConnStatus: (status: ConnStatus) => void;
  setLastPrice: (price: number | null) => void;
  setPriceChange24hPct: (pct: number | null) => void;
  setErrorMessage: (msg: string | null) => void;
}

export const useMarketStore = create<MarketState>((set) => ({
  symbol: 'BTCUSDT',
  timeframe: '15m',
  connStatus: 'connecting',
  lastPrice: null,
  priceChange24hPct: null,
  errorMessage: null,
  setSymbol: (symbol) => set({ symbol, lastPrice: null, priceChange24hPct: null, errorMessage: null }),
  setTimeframe: (timeframe) => set({ timeframe, errorMessage: null }),
  setConnStatus: (connStatus) => set({ connStatus }),
  setLastPrice: (lastPrice) => set({ lastPrice }),
  setPriceChange24hPct: (priceChange24hPct) => set({ priceChange24hPct }),
  setErrorMessage: (errorMessage) => set({ errorMessage }),
}));
