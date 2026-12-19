'use client';

import { create } from 'zustand';

export interface StudyOptions {
  fvg: boolean;
  vwap: boolean;
  filled: boolean;
  resetHour: number;
}

interface StudyState extends StudyOptions {
  drawing: boolean;
  ready: boolean;
  draw?: () => void;
  clear?: () => void;
  cancel?: () => void;
}
export const useStudyStore = create<StudyState>(() => ({
  fvg: false, vwap: false, filled: false, resetHour: 8,
  drawing: false, ready: false,
}));

