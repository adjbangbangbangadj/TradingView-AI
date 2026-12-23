'use client';

import { create } from 'zustand';
import { getDisplayNameForSymbol, isTimeframeSupported, MARKET_META } from '../market/catalog';
import type { Candle, ConnStatus, MarketType, SymbolId, Timeframe } from '../types';

interface MarketState {
  market: MarketType;
  symbol: SymbolId;
  displayName: string | undefined;
  timeframe: Timeframe;
  connStatus: ConnStatus;
  streamProvider: string | null;
  streamMessage: string | null;
  streamRttMs: number | null;
  streamReused: boolean;
  frameIntervalMs: number | null;
  lastPrice: number | null;
  spotMid: number | null;
  priceChange24hPct: number | null;
  liveCandle: Candle | null;
  errorMessage: string | null;
  setMarket: (market: MarketType, symbol?: SymbolId) => void;
  setSymbol: (symbol: SymbolId, displayName?: string) => void;
  setDisplayName: (name: string | undefined) => void;
  setTimeframe: (timeframe: Timeframe) => void;
  setConnStatus: (status: ConnStatus, provider?: string | null, message?: string | null) => void;
  setLastPrice: (price: number | null) => void;
  setPriceChange24hPct: (pct: number | null) => void;
  setLiveCandle: (candle: Candle | null) => void;
  setErrorMessage: (msg: string | null) => void;
}

export const useMarketStore = create<MarketState>((set) => ({
  market: 'crypto',
  symbol: 'BTCUSDT',
  displayName: 'Bitcoin / USDT',
  timeframe: '15m',
  connStatus: 'connecting',
  streamProvider: null,
  streamMessage: null,
  streamRttMs: null,
  streamReused: false,
  frameIntervalMs: null,
  lastPrice: null,
  spotMid: null,
  priceChange24hPct: null,
  liveCandle: null,
  errorMessage: null,

  // Select both in one store update so no stream starts for an intermediate default symbol.
  setMarket: (market, requested) =>
    set((s) => {
      if (s.market === market && (!requested || requested === s.symbol)) return s;
      const symbol = requested ?? MARKET_META[market].defaultSymbol;
      const nextTf: Timeframe = isTimeframeSupported(market, s.timeframe) ? s.timeframe : '1d';
      return {
        market,
        symbol,
        displayName: getDisplayNameForSymbol(market, symbol),
        timeframe: nextTf,
        connStatus: 'connecting',
        streamProvider: null,
        streamMessage: null,
        streamRttMs: null,
        streamReused: false,
        frameIntervalMs: null,
        lastPrice: null,
        spotMid: null,
        priceChange24hPct: null,
        liveCandle: null,
        errorMessage: null,
      };
    }),

  setSymbol: (symbol, displayName) =>
    set((s) => s.symbol === symbol ? s : ({
      connStatus: 'connecting',
      streamProvider: null,
      symbol,
      displayName: displayName ?? getDisplayNameForSymbol(s.market, symbol),
      lastPrice: null,
      spotMid: null,
      priceChange24hPct: null,
      liveCandle: null,
      streamMessage: null,
      streamRttMs: null,
      streamReused: false,
      frameIntervalMs: null,
      errorMessage: null,
    })),

  setDisplayName: (displayName) => set({ displayName }),

  setTimeframe: (timeframe) =>
    set((s) => {
      if (timeframe === s.timeframe || !isTimeframeSupported(s.market, timeframe)) return s;
      return { timeframe, liveCandle: null, errorMessage: null };
    }),

  setConnStatus: (connStatus, provider, message) =>
    set((s) => ({
      connStatus,
      streamProvider: provider !== undefined ? provider : s.streamProvider,
      streamMessage: message !== undefined ? message : s.streamMessage,
    })),

  setLastPrice: (lastPrice) => set({ lastPrice }),
  setPriceChange24hPct: (priceChange24hPct) => set({ priceChange24hPct }),
  setLiveCandle: (liveCandle) => set({ liveCandle }),
  setErrorMessage: (errorMessage) => set({ errorMessage }),
}));
