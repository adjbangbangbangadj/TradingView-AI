'use client';

import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from 'react';
import type { ChartController } from '@/lib/chart/controller';

interface ChartControllerContextValue {
  getController: () => ChartController | null;
  registerController: (controller: ChartController | null) => void;
}

const ChartControllerContext = createContext<ChartControllerContextValue | null>(null);

export function ChartControllerProvider({ children }: { children: ReactNode }) {
  const ref = useRef<ChartController | null>(null);

  const getController = useCallback(() => ref.current, []);
  const registerController = useCallback((controller: ChartController | null) => {
    ref.current = controller;
    if (typeof window !== 'undefined') {
      (window as unknown as { __chart?: ChartController | null }).__chart = controller;
    }
  }, []);

  const value = useMemo(
    () => ({ getController, registerController }),
    [getController, registerController],
  );

  return (
    <ChartControllerContext.Provider value={value}>{children}</ChartControllerContext.Provider>
  );
}

export function useChartController(): ChartControllerContextValue {
  const ctx = useContext(ChartControllerContext);
  if (!ctx) throw new Error('useChartController must be used inside ChartControllerProvider');
  return ctx;
}
