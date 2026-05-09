
/** A retrieved chunk prepared for prompt assembly. */
export interface ContextBlock {
  /** Origin step: 'vector-search' | 'keyword-search' | 'fts' */
  source: string;
  /** The chunk text content */
  content: string;
  /** Estimated token count (~4 chars per token) */
  tokens: number;
  /** Relevance score 0-1 */
  score: number;
  /** originalTokens / currentTokens. 1.0 = raw, >1.0 = pre-summarized */
  compressionRatio: number;
  /** Document ID this chunk belongs to */
  documentId?: string;
  /** Document name / filepath */
  documentName?: string;
  /** Chunk ID from database */
  chunkId?: string;
}

/** Result of knapsack selection. */
export interface KnapsackResult {
  selected: ContextBlock[];
  pruned: ContextBlock[];
  usedTokens: number;
  budgetTokens: number;
}

/** CLI provider identifier. */
export type ProviderId = 'claude' | 'ollama' | 'gemini';

/** Provider health status. */
export type ProviderHealth = 'healthy' | 'unhealthy' | 'unavailable';

/** Configuration for a single LLM provider. */
export interface ProviderConfig {
  id: ProviderId;
  /** Path to CLI binary (resolved at startup) */
  binaryPath: string | null;
  /** Current health status */
  health: ProviderHealth;
  /** Consecutive failure count */
  failureCount: number;
  /** Timestamp when circuit breaker opened */
  circuitOpenedAt: number | null;
  /** Timestamp of last successful call */
  lastSuccessAt: number | null;
}

/** The model category determines token budgets. */
export type ModelCategory = 'powerful' | 'balanced' | 'fast';

/** Assembled prompt sections before final concatenation. */
export interface PromptSections {
  top: string;
  middle: string;
  bottom: string;
  /** Sum of estimateTokens(top + middle + bottom). */
  totalTokens: number;
}

/** A conversation message from the database. */
export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  /** All sources retrieved for this message. Unlike ChatSourcesEvent.chunks, this does not track the 'used' flag. */
  sources: Array<{ documentId: string; name: string; score: number }> | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

/** SSE event types for chat streaming. */
export type SSEEventType =
  | 'chat:chunk'
  | 'chat:sources'
  | 'chat:done'
  | 'chat:error'
  | 'chat:tool_call'
  | 'chat:tool_result'
  | 'chat:provider_changed';

/** Shape of a chat:chunk SSE payload. */
export interface ChatChunkEvent {
  conversationId: string;
  content: string;
}

/** Shape of a chat:sources SSE payload. */
export interface ChatSourcesEvent {
  conversationId: string;
  chunks: Array<{ documentId: string; name: string; score: number; used: boolean }>;
}

/** Shape of a chat:done SSE payload. */
export interface ChatDoneEvent {
  conversationId: string;
  totalTokens: number;
}

/** Shape of a chat:error SSE payload. */
export interface ChatErrorEvent {
  conversationId: string;
  error: string;
  code?: string;
}

/** Shape of a chat:tool_call SSE payload — emitted when Claude invokes an MCP tool. */
export interface ChatToolCallEvent {
  conversationId: string;
  toolCallId: string;
  name: string;
  input: unknown;
}

/** Shape of a chat:tool_result SSE payload — emitted when a tool call returns. */
export interface ChatToolResultEvent {
  conversationId: string;
  toolCallId: string;
  content: string;
  isError: boolean;
}

/**
 * Shape of a chat:provider_changed SSE payload — emitted when the provider
 * fallback chain walks from one provider to the next mid-stream. The UI
 * should discard any text / tool-call state accumulated from the previous
 * provider since the new provider starts fresh.
 */
export interface ChatProviderChangedEvent {
  conversationId: string;
  /** The provider that is now producing output (e.g. 'ollama' after 'claude' failed). */
  provider: ProviderId;
}

/** CLI spawn result. */
export interface SpawnResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Options for spawning a CLI. */
export interface SpawnOptions {
  /** The command to run */
  command: string;
  /** Command arguments */
  args: string[];
  /** Filtered environment variables */
  env: Record<string, string>;
  /** Content to pipe via stdin */
  stdin?: string;
  /** Activity timeout in ms (default 600000 = 10min) */
  activityTimeoutMs?: number;
  /** Hard cap timeout in ms (default 3600000 = 60min) */
  hardCapTimeoutMs?: number;
  /** Callback for each stdout line (for streaming) */
  onStdoutLine?: (line: string) => void;
  /** Abort signal for client disconnect */
  signal?: AbortSignal;
}
