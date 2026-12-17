'use client';

import { create } from 'zustand';
import type { BacktestResult } from '../sandbox/types';

interface BacktestState {
  result: BacktestResult | null;
  panelOpen: boolean;
  panelCollapsed: boolean;
  running: boolean;
  error: string | null;
  setRunning: (running: boolean) => void;
  setError: (error: string | null) => void;
  setResult: (result: BacktestResult) => void;
  toggleCollapsed: () => void;
  setPanelOpen: (open: boolean) => void;
  clearResult: () => void;
}

export const useBacktestStore = create<BacktestState>((set) => ({
  result: null,
  panelOpen: false,
  panelCollapsed: false,
  running: false,
  error: null,
  setRunning: (running) => set({ running }),
  setError: (error) => set({ error }),
  setResult: (result) =>
    set({
      result,
      panelOpen: true,
      panelCollapsed: false,
      running: false,
      error: null,
    }),
  toggleCollapsed: () => set((s) => ({ panelCollapsed: !s.panelCollapsed })),
  setPanelOpen: (panelOpen) => set({ panelOpen }),
  clearResult: () =>
    set({
      result: null,
      panelOpen: false,
      panelCollapsed: false,
      error: null,
    }),
}));
