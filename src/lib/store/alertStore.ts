'use client';

import { create } from 'zustand';
import type { TriggeredAlertEvent } from '../chart/alertEngine';
import type { UserOverlayKind } from '../chart/constants';
import type { MarketType } from '../types';

export const ALERT_HISTORY_STORAGE_KEY = 'ai-chart-studio-alert-history-v1';
const MAX_HISTORY = 50;

export interface AlertLogEntry {
  id: string;
  market: MarketType;
  symbol: string;
  drawingId: string;
  drawingName: UserOverlayKind;
  levelLabel: string;
  targetPrice: number;
  hitPrice: number;
  direction: 'up' | 'down';
  triggeredAt: number;
  note?: string;
}

interface AlertStoreState {
  toasts: AlertLogEntry[];
  history: AlertLogEntry[];
  activeAlertCount: number;
  hydrated: boolean;
  hydrate: () => void;
  setActiveAlertCount: (count: number) => void;
  pushTriggered: (event: TriggeredAlertEvent, market: MarketType, symbol: string) => AlertLogEntry;
  dismissToast: (id: string) => void;
  clearHistory: () => void;
}

function readHistory(): AlertLogEntry[] {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ALERT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as AlertLogEntry[]).slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function writeHistory(entries: AlertLogEntry[]): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(ALERT_HISTORY_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY)));
  } catch {
    /* ignore */
  }
}

export const useAlertStore = create<AlertStoreState>((set, get) => ({
  toasts: [],
  history: [],
  activeAlertCount: 0,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    set({ history: readHistory(), hydrated: true });
  },
  setActiveAlertCount: (activeAlertCount) => set({ activeAlertCount }),
  pushTriggered: (event, market, symbol) => {
    const entry: AlertLogEntry = {
      id: event.id,
      market,
      symbol,
      drawingId: event.drawingId,
      drawingName: event.drawingName,
      levelLabel: event.levelLabel,
      targetPrice: event.targetPrice,
      hitPrice: event.hitPrice,
      direction: event.direction,
      triggeredAt: event.triggeredAt,
      note: event.note,
    };
    const nextHistory = [entry, ...get().history].slice(0, MAX_HISTORY);
    writeHistory(nextHistory);
    set((s) => ({
      toasts: [entry, ...s.toasts].slice(0, 4),
      history: nextHistory,
    }));
    return entry;
  },
  dismissToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    })),
  clearHistory: () => {
    writeHistory([]);
    set({ history: [] });
  },
}));
