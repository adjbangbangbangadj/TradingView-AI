'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_PERSONA_ID, PERSONA_PRESETS } from '../ai/personas';
import type { ModelProfile } from '../ai/providerPresets';

const DEFAULT_PROFILES: ModelProfile[] = [
  {
    id: 'default-ollama',
    name: 'Local Ollama',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    modelId: 'qwen2.5:7b',
    temperature: 0.3,
  },
];

interface SettingsState {
  profiles: ModelProfile[];
  activeProfileId: string;
  personaId: string;
  customPrompts: Record<string, string>;
  hasHydrated: boolean;
  setHasHydrated: (v: boolean) => void;
  setActiveProfileId: (id: string) => void;
  upsertProfile: (profile: ModelProfile) => void;
  deleteProfile: (id: string) => void;
  setPersonaId: (id: string) => void;
  setCustomPrompt: (personaId: string, prompt: string) => void;
  resetCustomPrompt: (personaId: string) => void;
  getActiveProfile: () => ModelProfile | null;
  getActivePersonaPrompt: () => string;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      profiles: DEFAULT_PROFILES,
      activeProfileId: DEFAULT_PROFILES[0]!.id,
      personaId: DEFAULT_PERSONA_ID,
      customPrompts: {},
      hasHydrated: false,

      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
      setActiveProfileId: (activeProfileId) => set({ activeProfileId }),

      upsertProfile: (profile) =>
        set((state) => {
          const exists = state.profiles.some((p) => p.id === profile.id);
          const profiles = exists
            ? state.profiles.map((p) => (p.id === profile.id ? profile : p))
            : [...state.profiles, profile];
          return { profiles, activeProfileId: profile.id };
        }),

      deleteProfile: (id) =>
        set((state) => {
          const profiles = state.profiles.filter((p) => p.id !== id);
          const activeProfileId =
            state.activeProfileId === id ? (profiles[0]?.id ?? '') : state.activeProfileId;
          return { profiles, activeProfileId };
        }),

      setPersonaId: (personaId) => set({ personaId }),

      setCustomPrompt: (personaId, prompt) =>
        set((state) => ({ customPrompts: { ...state.customPrompts, [personaId]: prompt } })),

      resetCustomPrompt: (personaId) =>
        set((state) => {
          const next = { ...state.customPrompts };
          delete next[personaId];
          return { customPrompts: next };
        }),

      getActiveProfile: () => {
        const { profiles, activeProfileId } = get();
        return profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;
      },

      getActivePersonaPrompt: () => {
        const { personaId, customPrompts } = get();
        const custom = customPrompts[personaId]?.trim();
        if (custom) return custom;
        return (
          PERSONA_PRESETS.find((p) => p.id === personaId)?.prompt ?? PERSONA_PRESETS[0]!.prompt
        );
      },
    }),
    {
      name: 'ai-chart-studio-settings-v1',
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
        profiles: s.profiles,
        activeProfileId: s.activeProfileId,
        personaId: s.personaId,
        customPrompts: s.customPrompts,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    },
  ),
);
