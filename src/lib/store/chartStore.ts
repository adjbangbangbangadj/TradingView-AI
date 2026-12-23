'use client';

import { create } from 'zustand';
import type { DrawingToolId } from '../chart/constants';
import type { IndicatorName, SelectedOverlaySnapshot } from '../chart/controller';
import type { MagnetMode } from '../chart/fibonacciMath';
import { loadMagnetMode, saveMagnetMode } from '../chart/userDrawings';

interface ChartUiState {
  ready: boolean;
  activeIndicators: IndicatorName[];
  aiOverlayCount: number;
  userOverlayCount: number;
  backtestOverlayCount: number;
  activeDrawingTool: DrawingToolId;
  magnetMode: MagnetMode;
  selectedUserOverlayId: string | null;
  selectedOverlay: SelectedOverlaySnapshot | null;
  setReady: (ready: boolean) => void;
  setActiveDrawingTool: (tool: DrawingToolId) => void;
  setMagnetMode: (mode: MagnetMode) => void;
  hydrateMagnetMode: () => MagnetMode;
  setSelectedUserOverlayId: (id: string | null) => void;
  setSelectedOverlay: (snapshot: SelectedOverlaySnapshot | null) => void;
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
  magnetMode: 'off',
  selectedUserOverlayId: null,
  selectedOverlay: null,
  setReady: (ready) => set({ ready }),
  setActiveDrawingTool: (activeDrawingTool) => set({ activeDrawingTool }),
  setMagnetMode: (magnetMode) => {
    saveMagnetMode(magnetMode);
    set({ magnetMode });
  },
  hydrateMagnetMode: () => {
    const mode = loadMagnetMode();
    set({ magnetMode: mode });
    return mode;
  },
  setSelectedUserOverlayId: (selectedUserOverlayId) => set({ selectedUserOverlayId }),
  setSelectedOverlay: (selectedOverlay) =>
    set({
      selectedOverlay,
      selectedUserOverlayId: selectedOverlay?.id ?? null,
    }),
  syncFromChart: (activeIndicators, aiOverlayCount, userOverlayCount, backtestOverlayCount) =>
    set((s) => ({
      activeIndicators,
      aiOverlayCount,
      userOverlayCount: userOverlayCount ?? s.userOverlayCount,
      backtestOverlayCount: backtestOverlayCount ?? s.backtestOverlayCount,
    })),
}));
