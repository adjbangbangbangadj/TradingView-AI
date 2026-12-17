'use client';

import { create } from 'zustand';
import { SAMPLE_CUSTOM_INDICATOR } from '../sandbox/presets';
import type { CustomIndicatorDef } from '../sandbox/types';

export const CUSTOM_INDICATORS_STORAGE_KEY = 'ai-chart-studio:custom-indicators:v1';

export interface CustomIndicatorRuntimeMeta {
  durationMs?: number;
  validBars?: number;
  latest?: Record<string, number | null>;
  error?: string | null;
  updatedAt: number;
}

function loadFromStorage(): CustomIndicatorDef[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_INDICATORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomIndicatorDef =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.code === 'string' &&
        Array.isArray(item.figures),
    );
  } catch {
    return [];
  }
}

function saveToStorage(indicators: readonly CustomIndicatorDef[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_INDICATORS_STORAGE_KEY, JSON.stringify(indicators));
  } catch {
    // Ignore storage quota errors
  }
}

interface CustomIndicatorState {
  hydrated: boolean;
  indicators: CustomIndicatorDef[];
  runtime: Record<string, CustomIndicatorRuntimeMeta>;
  hydrate: () => void;
  upsertIndicator: (
    input: Omit<CustomIndicatorDef, 'createdAt' | 'updatedAt'> & {
      createdAt?: number;
      updatedAt?: number;
    },
  ) => CustomIndicatorDef;
  setEnabled: (id: string, enabled: boolean) => void;
  removeIndicator: (id: string) => void;
  setRuntimeMeta: (id: string, meta: CustomIndicatorRuntimeMeta) => void;
  importSample: () => CustomIndicatorDef;
}

export const useCustomIndicatorStore = create<CustomIndicatorState>((set, get) => ({
  hydrated: false,
  indicators: [],
  runtime: {},

  hydrate: () => {
    if (get().hydrated) return;
    const loaded = loadFromStorage();
    set({ hydrated: true, indicators: loaded });
  },

  upsertIndicator: (input) => {
    const now = Date.now();
    const existing = get().indicators.find((i) => i.id === input.id);
    const nextDef: CustomIndicatorDef = {
      ...input,
      createdAt: existing?.createdAt ?? input.createdAt ?? now,
      updatedAt: now,
    };
    const nextList = existing
      ? get().indicators.map((i) => (i.id === input.id ? nextDef : i))
      : [...get().indicators, nextDef];
    saveToStorage(nextList);
    set({ indicators: nextList });
    return nextDef;
  },

  setEnabled: (id, enabled) => {
    const nextList = get().indicators.map((i) =>
      i.id === id ? { ...i, enabled, updatedAt: Date.now() } : i,
    );
    saveToStorage(nextList);
    set({ indicators: nextList });
  },

  removeIndicator: (id) => {
    const nextList = get().indicators.filter((i) => i.id !== id);
    saveToStorage(nextList);
    set((s) => {
      const nextRuntime = { ...s.runtime };
      delete nextRuntime[id];
      return { indicators: nextList, runtime: nextRuntime };
    });
  },

  setRuntimeMeta: (id, meta) =>
    set((s) => ({
      runtime: { ...s.runtime, [id]: meta },
    })),

  importSample: () => get().upsertIndicator({ ...SAMPLE_CUSTOM_INDICATOR }),
}));
