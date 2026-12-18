'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { MarketType, ProviderId } from '../types';

export type CryptoProviderId = 'binance' | 'okx';
export type UsStockProviderId = 'yahoo' | 'finnhub' | 'alpaca' | 'polygon';

export interface ActiveMarketSource {
  provider: ProviderId;
  apiKey?: string;
  apiSecret?: string;
  customBaseUrl?: string;
  customStreamUrl?: string;
}

interface DataSourceState {
  cryptoProvider: CryptoProviderId;
  usStockProvider: UsStockProviderId;
  finnhubApiKey: string;
  alpacaApiKey: string;
  alpacaApiSecret: string;
  polygonApiKey: string;
  cnAShareProvider: 'eastmoney' | 'custom_http';
  customBridgeUrl: string;
  customBridgeStreamUrl: string;
  customBridgeKey: string;
  configVersion: number;
  setCryptoConfig: (provider: CryptoProviderId) => void;
  setUsStockConfig: (opts: {
    provider: UsStockProviderId;
    finnhubApiKey?: string;
    alpacaApiKey?: string;
    alpacaApiSecret?: string;
    polygonApiKey?: string;
  }) => void;
  setCnAShareConfig: (
    provider: 'eastmoney' | 'custom_http',
    customBridgeUrl: string,
    customBridgeKey: string,
    customBridgeStreamUrl?: string,
  ) => void;
  getSourceForMarket: (market: MarketType) => ActiveMarketSource;
}

export const useDataSourceStore = create<DataSourceState>()(
  persist(
    (set, get) => ({
      cryptoProvider: 'binance',
      usStockProvider: 'yahoo',
      finnhubApiKey: '',
      alpacaApiKey: '',
      alpacaApiSecret: '',
      polygonApiKey: '',
      cnAShareProvider: 'eastmoney',
      customBridgeUrl: 'http://127.0.0.1:8000/klines',
      customBridgeStreamUrl: '',
      customBridgeKey: '',
      configVersion: 0,

      setCryptoConfig: (cryptoProvider) =>
        set((s) => ({
          cryptoProvider,
          configVersion: s.configVersion + 1,
        })),

      setUsStockConfig: ({ provider, finnhubApiKey, alpacaApiKey, alpacaApiSecret, polygonApiKey }) =>
        set((s) => ({
          usStockProvider: provider,
          finnhubApiKey: finnhubApiKey !== undefined ? finnhubApiKey.trim() : s.finnhubApiKey,
          alpacaApiKey: alpacaApiKey !== undefined ? alpacaApiKey.trim() : s.alpacaApiKey,
          alpacaApiSecret: alpacaApiSecret !== undefined ? alpacaApiSecret.trim() : s.alpacaApiSecret,
          polygonApiKey: polygonApiKey !== undefined ? polygonApiKey.trim() : s.polygonApiKey,
          configVersion: s.configVersion + 1,
        })),

      setCnAShareConfig: (cnAShareProvider, customBridgeUrl, customBridgeKey, customBridgeStreamUrl) =>
        set((s) => ({
          cnAShareProvider,
          customBridgeUrl: customBridgeUrl.trim(),
          customBridgeKey: customBridgeKey.trim(),
          customBridgeStreamUrl:
            customBridgeStreamUrl !== undefined ? customBridgeStreamUrl.trim() : s.customBridgeStreamUrl,
          configVersion: s.configVersion + 1,
        })),

      getSourceForMarket: (market) => {
        const s = get();
        if (market === 'crypto') return { provider: s.cryptoProvider };
        if (market === 'commodity') return { provider: 'eastmoney_commodity' };
        if (market === 'index_futures') return { provider: 'eastmoney_futures' };
        if (market === 'us_stock') {
          if (s.usStockProvider === 'finnhub') {
            return { provider: 'finnhub', ...(s.finnhubApiKey ? { apiKey: s.finnhubApiKey } : {}) };
          }
          if (s.usStockProvider === 'alpaca') {
            return {
              provider: 'alpaca',
              ...(s.alpacaApiKey ? { apiKey: s.alpacaApiKey } : {}),
              ...(s.alpacaApiSecret ? { apiSecret: s.alpacaApiSecret } : {}),
            };
          }
          if (s.usStockProvider === 'polygon') {
            return { provider: 'polygon', ...(s.polygonApiKey ? { apiKey: s.polygonApiKey } : {}) };
          }
          return { provider: 'yahoo' };
        }
        return {
          provider: s.cnAShareProvider,
          ...(s.cnAShareProvider === 'custom_http'
            ? {
                customBaseUrl: s.customBridgeUrl,
                ...(s.customBridgeStreamUrl ? { customStreamUrl: s.customBridgeStreamUrl } : {}),
                ...(s.customBridgeKey ? { apiKey: s.customBridgeKey } : {}),
              }
            : {}),
        };
      },
    }),
    {
      name: 'ai-chart-studio-datasources-v1',
      storage: createJSONStorage(() =>
        typeof window !== 'undefined'
          ? window.localStorage
          : {
              getItem: () => null,
              setItem: () => {},
              removeItem: () => {},
            },
      ),
      partialize: (s) => ({
        cryptoProvider: s.cryptoProvider,
        usStockProvider: s.usStockProvider,
        finnhubApiKey: s.finnhubApiKey,
        alpacaApiKey: s.alpacaApiKey,
        alpacaApiSecret: s.alpacaApiSecret,
        polygonApiKey: s.polygonApiKey,
        cnAShareProvider: s.cnAShareProvider,
        customBridgeUrl: s.customBridgeUrl,
        customBridgeStreamUrl: s.customBridgeStreamUrl,
        customBridgeKey: s.customBridgeKey,
      }),
    },
  ),
);
