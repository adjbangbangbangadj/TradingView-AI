'use client';

import { create } from 'zustand';
import type { DrawingToolId } from '../chart/constants';
import type { IndicatorName } from '../chart/controller';

interface ChartUiState {
  ready: boolean;
  activeIndicators: IndicatorName[];
  aiOverlayCount: number;
  userOverlayCount: number;
  backtestOverlayCount: number;
  activeDrawingTool: DrawingToolId;
  magnetEnabled: boolean;
  selectedUserOverlayId: string | null;
  setReady: (ready: boolean) => void;
  setActiveDrawingTool: (tool: DrawingToolId) => void;
  setMagnetEnabled: (enabled: boolean) => void;
  setSelectedUserOverlayId: (id: string | null) => void;
  syncFromChart: (
    activeIndicators: IndicatorName[],
    aiOverlayCount: number,
    userOverlayCount?: number,
    backtestOverlayCount?: number,
  ) => void;
}

export const useChartStore = create<ChartUiState>((set) => ({
  ready: false,
  activeIndicators: ['VOL'],
  aiOverlayCount: 0,
  userOverlayCount: 0,
  backtestOverlayCount: 0,
  activeDrawingTool: 'pointer',
  magnetEnabled: false,
  selectedUserOverlayId: null,
  setReady: (ready) => set({ ready }),
  setActiveDrawingTool: (activeDrawingTool) => set({ activeDrawingTool }),
  setMagnetEnabled: (magnetEnabled) => set({ magnetEnabled }),
  setSelectedUserOverlayId: (selectedUserOverlayId) => set({ selectedUserOverlayId }),
  syncFromChart: (activeIndicators, aiOverlayCount, userOverlayCount, backtestOverlayCount) =>
    set((s) => ({
      activeIndicators,
      aiOverlayCount,
      userOverlayCount: userOverlayCount ?? s.userOverlayCount,
      backtestOverlayCount: backtestOverlayCount ?? s.backtestOverlayCount,
    })),
}));
