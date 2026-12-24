'use client';

import { create } from 'zustand';
import type { DrawingToolId } from '../chart/constants';
import type { IndicatorName, SelectedOverlaySnapshot } from '../chart/controller';
import type { MagnetMode } from '../chart/fibonacciMath';
import {
  loadFavoritesBarPos,
  loadFavoritesCollapsed,
  loadFavoriteTools,
  loadMagnetMode,
  loadStayInDrawingMode,
  saveFavoritesBarPos,
  saveFavoritesCollapsed,
  saveFavoriteTools,
  saveMagnetMode,
  saveStayInDrawingMode,
} from '../chart/userDrawings';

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
  // Phase 3B efficiency state
  stayInDrawingMode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  objectTreeOpen: boolean;
  coordinatesTargetId: string | null;
  drawingsVersion: number;
  favoriteTools: DrawingToolId[];
  favoritesBarPos: { x: number; y: number } | null;
  favoritesCollapsed: boolean;
  setReady: (ready: boolean) => void;
  setActiveDrawingTool: (tool: DrawingToolId) => void;
  setMagnetMode: (mode: MagnetMode) => void;
  hydrateMagnetMode: () => MagnetMode;
  hydratePreferences: () => void;
  setStayInDrawingMode: (enabled: boolean) => void;
  setHistoryState: (canUndo: boolean, canRedo: boolean) => void;
  setObjectTreeOpen: (open: boolean) => void;
  toggleObjectTree: () => void;
  setCoordinatesTargetId: (id: string | null) => void;
  bumpDrawingsVersion: () => void;
  toggleFavoriteTool: (tool: Exclude<DrawingToolId, 'pointer'>) => void;
  setFavoritesBarPos: (pos: { x: number; y: number } | null) => void;
  setFavoritesCollapsed: (collapsed: boolean) => void;
  clearFavorites: () => void;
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
  stayInDrawingMode: false,
  canUndo: false,
  canRedo: false,
  objectTreeOpen: false,
  coordinatesTargetId: null,
  drawingsVersion: 0,
  favoriteTools: [],
  favoritesBarPos: null,
  favoritesCollapsed: false,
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
  hydratePreferences: () => {
    set({
      stayInDrawingMode: loadStayInDrawingMode(),
      favoriteTools: loadFavoriteTools(),
      favoritesBarPos: loadFavoritesBarPos(),
      favoritesCollapsed: loadFavoritesCollapsed(),
    });
  },
  setStayInDrawingMode: (stayInDrawingMode) => {
    saveStayInDrawingMode(stayInDrawingMode);
    set({ stayInDrawingMode });
  },
  setHistoryState: (canUndo, canRedo) => set({ canUndo, canRedo }),
  setObjectTreeOpen: (objectTreeOpen) => set({ objectTreeOpen }),
  toggleObjectTree: () => set((s) => ({ objectTreeOpen: !s.objectTreeOpen })),
  setCoordinatesTargetId: (coordinatesTargetId) => set({ coordinatesTargetId }),
  bumpDrawingsVersion: () => set((s) => ({ drawingsVersion: s.drawingsVersion + 1 })),
  toggleFavoriteTool: (tool) =>
    set((s) => {
      const exists = s.favoriteTools.includes(tool);
      const next = exists
        ? s.favoriteTools.filter((t) => t !== tool)
        : [...s.favoriteTools, tool];
      saveFavoriteTools(next);
      return { favoriteTools: next };
    }),
  setFavoritesBarPos: (favoritesBarPos) => {
    saveFavoritesBarPos(favoritesBarPos);
    set({ favoritesBarPos });
  },
  setFavoritesCollapsed: (favoritesCollapsed) => {
    saveFavoritesCollapsed(favoritesCollapsed);
    set({ favoritesCollapsed });
  },
  clearFavorites: () => {
    saveFavoriteTools([]);
    saveFavoritesBarPos(null);
    saveFavoritesCollapsed(false);
    set({ favoriteTools: [], favoritesBarPos: null, favoritesCollapsed: false });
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
