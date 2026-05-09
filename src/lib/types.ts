
// --- Collections ---

export interface ChunkingConfig {
  strategy: 'code' | 'markdown' | 'paragraph' | 'recursive';
  maxChunkSize: number;
  overlap: number;
  summarizeChunks: boolean;
}

export interface Collection {
  id: string;
  name: string;
  description: string | null;
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
  chunkingConfig: ChunkingConfig;
  sourcePath: string | null;
  lastSyncedAt: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionStats {
  totalDocuments: number;
  totalChunks: number;
  lastSyncedAt: string | null;
}

export interface CreateCollectionPayload {
  name: string;
  description?: string;
  embeddingProvider?: string;
  embeddingModel?: string;
  embeddingDimensions?: number;
  sourcePath?: string;
  chunkingConfig?: Partial<ChunkingConfig>;
}

export interface UpdateCollectionPayload extends Partial<CreateCollectionPayload> {}

/** Response from PUT /api/collections/:id */
export interface UpdateCollectionResponse extends Collection {
  /** True when embeddingModel or chunkingConfig.strategy changed and all docs were reset. */
  reindexRequired: boolean;
}

// --- Documents ---

export type DocumentStatus = 'unprocessed' | 'processing' | 'indexed' | 'error' | 'archived';
export type DocumentType = 'code' | 'markdown' | 'pdf' | 'text' | 'other';

export interface Document {
  id: string;
  collectionId: string;
  name: string;
  mimeType: string;
  content: string;
  contentHash: string | null;
  documentType: DocumentType;
  source: string | null;
  metadata: Record<string, unknown> | null;
  status: DocumentStatus;
  errorMessage: string | null;
  tokenCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateDocumentPayload {
  name?: string;
  content?: string;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  collectionId: string;
  content: string;
  chunkIndex: number;
  tokenCount: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

// --- Search ---

export interface SearchPayload {
  query: string;
  topK?: number;
  similarityThreshold?: number;
  keywords?: string[];
  contextConfig?: Record<string, unknown>;
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  content: string;
  score: number;
  metadata: Record<string, unknown> | null;
}

/** Reranker tier: 1 = Nemotron sidecar, 2 = in-process MiniLM, 3 = fallback passthrough. */
export type RerankerTier = 1 | 2 | 3;

export interface SearchResponse {
  results: SearchResult[];
  totalCandidates: number;
  rerankerTier: RerankerTier;
  cacheHit: boolean;
  latencyMs: number;
}

// --- Conversations ---

export interface Conversation {
  id: string;
  title: string | null;
  collectionId: string;
  status: 'active' | 'completed';
  createdAt: string;
  updatedAt: string;
}

export interface CreateConversationPayload {
  collectionId: string;
  title?: string;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources: Array<{ documentId: string; name: string; score: number }> | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface SendMessagePayload {
  content: string;
  contextConfig?: {
    topK?: number;
    similarityThreshold?: number;
    queryExpansionEnabled?: boolean;
    hydeEnabled?: boolean;
    mmrEnabled?: boolean;
    bypassCache?: boolean;
  };
}

// --- Indexing ---

export type IndexingStatus = 'idle' | 'queued' | 'processing' | 'completed' | 'failed';

export interface IndexingState {
  collectionId: string;
  status: IndexingStatus;
  filesDiscovered: number;
  filesProcessed: number;
  chunksCreated: number;
  vectorsCreated: number;
  failedFiles: number;
  startedAt: string | null;
  completedAt: string | null;
  errors: Array<{ file: string; reason: string }>;
}

export interface IndexTriggerResponse {
  jobId: string;
  message: string;
}

// --- Health ---

export interface HealthCheck {
  status: 'ok';
  uptime: number;
}

export type ProviderResolutionStatus = 'resolved' | 'missing';

export interface ProviderStatusMap {
  claude: ProviderResolutionStatus;
  ollama: ProviderResolutionStatus;
  gemini: ProviderResolutionStatus;
}

export interface ReadinessCheck {
  status: 'ready' | 'degraded' | 'not_ready';
  checks: {
    postgres: 'ok' | 'unavailable';
    redis: 'ok' | 'unavailable';
    ollama: 'ok' | 'unavailable' | 'missing_models';
    reranker?: 'ok' | 'unavailable';
    /** CLI binary resolution per provider — which chat provider the fallback chain can actually reach. */
    providers?: ProviderStatusMap;
  };
  /** Models that are required but not pulled in Ollama. Present when ollama === 'missing_models'. */
  missingModels?: string[];
}

// --- SSE Events ---

export interface SSEIndexStarted {
  collectionId: string;
  totalFiles: number;
}

export interface SSEIndexProgress {
  collectionId: string;
  documentId: string;
  chunksCreated: number;
}

export interface SSEIndexCompleted {
  collectionId: string;
  filesProcessed: number;
  totalFiles: number;
  durationMs: number;
}

export interface SSEIndexFailed {
  collectionId: string;
  error: string;
}

export interface SSEChatChunk {
  conversationId: string;
  content: string;
}

export interface SSEChatSources {
  conversationId: string;
  chunks: Array<{ documentId: string; name: string; score: number; used: boolean; content?: string }>;
}

export interface SSEChatDone {
  conversationId: string;
  totalTokens: number;
}

export interface SSEChatError {
  conversationId: string;
  error: string;
}

/** Emitted when Claude invokes an MCP tool during a chat turn. */
export interface SSEChatToolCall {
  conversationId: string;
  toolCallId: string;
  name: string;
  input: unknown;
}

/** Emitted when an MCP tool call returns. */
export interface SSEChatToolResult {
  conversationId: string;
  toolCallId: string;
  content: string;
  isError: boolean;
}

/**
 * Emitted when the provider fallback chain switches mid-stream (e.g. Claude
 * failed, Ollama took over). The UI should discard any text / tool-call
 * state accumulated from the previous provider.
 */
export interface SSEChatProviderChanged {
  conversationId: string;
  provider: 'claude' | 'ollama' | 'gemini';
}

// --- Answer SSE Events (POST /api/collections/:id/answer) ---

export interface SSEAnswerChunk {
  collectionId: string;
  content: string;
}

export interface SSEAnswerSources {
  collectionId: string;
  chunks: Array<{ documentId: string; name: string; score: number; used: boolean; content?: string }>;
  /** Reranker tier that produced these chunks. Parity with /search response. */
  rerankerTier?: RerankerTier;
  cacheHit?: boolean;
  latencyMs?: number;
}

export interface SSEAnswerDone {
  collectionId: string;
  totalTokens: number;
}

export interface SSEAnswerError {
  collectionId: string;
  error: string;
  code?: string;
}

/** Emitted when Claude invokes an MCP tool during an Ask AI turn. */
export interface SSEAnswerToolCall {
  collectionId: string;
  toolCallId: string;
  name: string;
  input: unknown;
}

/** Emitted when an MCP tool call returns in an Ask AI turn. */
export interface SSEAnswerToolResult {
  collectionId: string;
  toolCallId: string;
  content: string;
  isError: boolean;
}

/** Emitted when the provider fallback chain switches mid-stream on Ask AI. */
export interface SSEAnswerProviderChanged {
  collectionId: string;
  provider: 'claude' | 'ollama' | 'gemini';
}

/**
 * Interleaved view of a streaming assistant turn.
 *
 * The backend emits text chunks and tool calls as separate SSE events, but
 * the UX wants to render them in order — Claude might say "Let me look..."
 * (text), call `find_symbol` (tool_call), then say "Found it in …" (text).
 * Rendering those as three siblings preserves that cadence.
 *
 * Consecutive `chat:chunk` events coalesce into the same text segment. Any
 * `chat:tool_call` opens a new segment; the next `chat:chunk` after that
 * opens a fresh text segment so the ordering is preserved.
 *
 * Tool-call status transitions:
 *   - `pending`  — opened by chat:tool_call, awaiting a result.
 *   - `resolved` — chat:tool_result with isError=false updated the segment.
 *   - `error`    — chat:tool_result with isError=true, or a matching
 *                  tool_use/tool_result pair never arrived before done.
 */
export type StreamSegment =
  | { kind: 'text'; content: string }
  | {
      kind: 'tool_call';
      id: string;
      name: string;
      input: unknown;
      status: 'pending' | 'resolved' | 'error';
      result?: string;
    };

// --- Pagination ---

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

// --- Errors ---

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: Array<{ path: string; message: string }>;
  };
}
