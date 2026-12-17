'use client';

import { create } from 'zustand';
import { listPlaybookDocs, removePlaybookDoc, savePlaybookDoc } from '../playbook/db';
import { SAMPLE_CORE_RULES, SAMPLE_PLAYBOOK_DOC } from '../playbook/samplePlaybook';
import type { PlaybookDoc, RetrievedChunk } from '../playbook/types';

interface PlaybookState {
  docs: PlaybookDoc[];
  loaded: boolean;
  citationsByUserMsgId: Record<string, RetrievedChunk[]>;
  hydrate: () => Promise<void>;
  upsertDoc: (doc: PlaybookDoc) => Promise<void>;
  toggleEnabled: (id: string) => Promise<void>;
  togglePinned: (id: string) => Promise<void>;
  deleteDoc: (id: string) => Promise<void>;
  importSamplePlaybook: () => Promise<void>;
  setTurnCitations: (userMsgId: string, chunks: RetrievedChunk[]) => void;
  clearTurnCitations: () => void;
}

export const usePlaybookStore = create<PlaybookState>((set, get) => ({
  docs: [],
  loaded: false,
  citationsByUserMsgId: {},

  hydrate: async () => {
    if (get().loaded) return;
    const docs = await listPlaybookDocs();
    set({ docs, loaded: true });
  },

  upsertDoc: async (doc) => {
    const nextDoc = { ...doc, updatedAt: Date.now() };
    await savePlaybookDoc(nextDoc);
    set((s) => {
      const exists = s.docs.some((d) => d.id === nextDoc.id);
      const docs = exists
        ? s.docs.map((d) => (d.id === nextDoc.id ? nextDoc : d))
        : [nextDoc, ...s.docs];
      return { docs };
    });
  },

  toggleEnabled: async (id) => {
    const target = get().docs.find((d) => d.id === id);
    if (!target) return;
    await get().upsertDoc({ ...target, enabled: !target.enabled });
  },

  togglePinned: async (id) => {
    const target = get().docs.find((d) => d.id === id);
    if (!target) return;
    await get().upsertDoc({ ...target, isPinned: !target.isPinned });
  },

  deleteDoc: async (id) => {
    await removePlaybookDoc(id);
    set((s) => ({ docs: s.docs.filter((d) => d.id !== id) }));
  },

  importSamplePlaybook: async () => {
    await get().upsertDoc({ ...SAMPLE_CORE_RULES, enabled: true, isPinned: true });
    await get().upsertDoc({ ...SAMPLE_PLAYBOOK_DOC, enabled: true, isPinned: false });
  },

  setTurnCitations: (userMsgId, chunks) =>
    set((s) => ({
      citationsByUserMsgId: { ...s.citationsByUserMsgId, [userMsgId]: chunks },
    })),

  clearTurnCitations: () => set({ citationsByUserMsgId: {} }),
}));
