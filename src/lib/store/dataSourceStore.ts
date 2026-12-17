'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { MarketType, ProviderId } from '../types';

export interface ActiveMarketSource {
  provider: ProviderId;
  apiKey?: string;
  customBaseUrl?: string;
}

interface DataSourceState {
  usStockProvider: 'yahoo' | 'polygon';
  polygonApiKey: string;
  cnAShareProvider: 'eastmoney' | 'custom_http';
  customBridgeUrl: string;
  customBridgeKey: string;
  configVersion: number;
  setUsStockConfig: (provider: 'yahoo' | 'polygon', polygonApiKey: string) => void;
  setCnAShareConfig: (provider: 'eastmoney' | 'custom_http', customBridgeUrl: string, customBridgeKey: string) => void;
  getSourceForMarket: (market: MarketType) => ActiveMarketSource;
}

export const useDataSourceStore = create<DataSourceState>()(
  persist(
    (set, get) => ({
      usStockProvider: 'yahoo',
      polygonApiKey: '',
      cnAShareProvider: 'eastmoney',
      customBridgeUrl: 'http://127.0.0.1:8000/klines',
      customBridgeKey: '',
      configVersion: 0,

      setUsStockConfig: (usStockProvider, polygonApiKey) =>
        set((s) => ({
          usStockProvider,
          polygonApiKey: polygonApiKey.trim(),
          configVersion: s.configVersion + 1,
        })),

      setCnAShareConfig: (cnAShareProvider, customBridgeUrl, customBridgeKey) =>
        set((s) => ({
          cnAShareProvider,
          customBridgeUrl: customBridgeUrl.trim(),
          customBridgeKey: customBridgeKey.trim(),
          configVersion: s.configVersion + 1,
        })),

      getSourceForMarket: (market) => {
        const s = get();
        if (market === 'crypto') return { provider: 'binance' };
        if (market === 'us_stock') {
          return {
            provider: s.usStockProvider,
            ...(s.usStockProvider === 'polygon' && s.polygonApiKey ? { apiKey: s.polygonApiKey } : {}),
          };
        }
        return {
          provider: s.cnAShareProvider,
          ...(s.cnAShareProvider === 'custom_http'
            ? {
                customBaseUrl: s.customBridgeUrl,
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
        usStockProvider: s.usStockProvider,
        polygonApiKey: s.polygonApiKey,
        cnAShareProvider: s.cnAShareProvider,
        customBridgeUrl: s.customBridgeUrl,
        customBridgeKey: s.customBridgeKey,
      }),
    },
  ),
);
