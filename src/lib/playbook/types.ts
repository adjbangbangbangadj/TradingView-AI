export interface PlaybookDoc {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
  /** Tier 1: always injected into system prompt (capped at PINNED_CHAR_BUDGET) */
  isPinned: boolean;
  updatedAt: number;
}

export interface PlaybookChunk {
  id: string;
  docId: string;
  docTitle: string;
  sectionPath: string;
  content: string;
}

export interface RetrievedChunk extends PlaybookChunk {
  score: number;
  tier: 'pinned' | 'retrieved';
}

export interface PlaybookRetrievalResult {
  hasActivePlaybook: boolean;
  pinnedChunks: RetrievedChunk[];
  retrievedChunks: RetrievedChunk[];
  allChunks: RetrievedChunk[];
  promptBlock: string;
}
