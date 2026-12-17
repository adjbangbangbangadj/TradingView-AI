'use client';

import { create } from 'zustand';
import type { IndicatorName } from '../chart/controller';

interface ChartUiState {
  ready: boolean;
  activeIndicators: IndicatorName[];
  aiOverlayCount: number;
  setReady: (ready: boolean) => void;
  syncFromChart: (activeIndicators: IndicatorName[], aiOverlayCount: number) => void;
}

export const useChartStore = create<ChartUiState>((set) => ({
  ready: false,
  activeIndicators: ['VOL'],
  aiOverlayCount: 0,
  setReady: (ready) => set({ ready }),
  syncFromChart: (activeIndicators, aiOverlayCount) => set({ activeIndicators, aiOverlayCount }),
}));
