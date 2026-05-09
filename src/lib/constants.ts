
export const API_BASE = '/api';

export const QUERY_KEYS = {
  collections: ['collections'] as const,
  collection: (id: string) => ['collections', id] as const,
  collectionStats: (id: string) => ['collections', id, 'stats'] as const,
  documents: (collectionId: string) => ['collections', collectionId, 'documents'] as const,
  document: (id: string) => ['documents', id] as const,
  documentChunks: (id: string) => ['documents', id, 'chunks'] as const,
  conversations: ['conversations'] as const,
  conversation: (id: string) => ['conversations', id] as const,
  messages: (conversationId: string) => ['conversations', conversationId, 'messages'] as const,
  indexingStatus: (collectionId: string) => ['collections', collectionId, 'indexing'] as const,
  health: ['health'] as const,
  healthReady: ['health', 'ready'] as const,
} as const;

export const EMBEDDING_MODELS = [
  { value: 'nomic-embed-text-v2-moe', label: 'Nomic Embed Text v2 MoE (768d)', dimensions: 768 },
  { value: 'all-MiniLM-L6-v2', label: 'MiniLM L6 v2 — Fallback (384d)', dimensions: 384 },
] as const;

export const CHUNKING_STRATEGIES = [
  { value: 'code', label: 'Code (AST-aware)' },
  { value: 'markdown', label: 'Markdown (heading-based)' },
  { value: 'paragraph', label: 'Plain Text (fixed-size)' },
  { value: 'recursive', label: 'General (recursive)' },
] as const;

export const DOCUMENT_STATUSES: Record<string, { label: string; color: string }> = {
  unprocessed: { label: 'Pending', color: 'text-text-muted' },
  processing: { label: 'Processing', color: 'text-brain-500' },
  indexed: { label: 'Indexed', color: 'text-success' },
  error: { label: 'Error', color: 'text-error' },
  archived: { label: 'Archived', color: 'text-text-muted' },
};
