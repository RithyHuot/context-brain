
// ---------- JSON-RPC ----------

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

// ---------- MCP Protocol ----------

export interface McpInitializeParams {
  repoPath: string;
  grammarsDir: string;
}

export interface McpInitializeResult {
  repoPath: string;
  grammarsDir: string;
  language: string;
  manifest: Record<string, unknown>;
}

export interface McpToolCallParams {
  name: string;
  arguments: Record<string, unknown>;
}

export interface McpToolCallResult {
  content: Array<{ type: 'text'; text: string }>;
  // Per MCP 2025-06-18: tool execution failures are surfaced through the
  // result envelope (isError: true) so the model can see and recover from
  // them. JSON-RPC errors are reserved for protocol-level failures.
  isError?: boolean;
}

// ---------- Pool ----------

export type PoolSlotState = 'available' | 'busy' | 'dead' | 'respawning';

export interface PoolHealthStats {
  available: number;
  busy: number;
  dead: number;
  waitQueueDepth: number;
  poolSize: number;
}

// ---------- Tool Results ----------

export interface SymbolLocation {
  path: string;
  line: number;
  column: number;
}

export interface CodeChunk {
  filepath: string;
  text: string;
  startLine: number;
  endLine: number;
}

export interface ExpandedNode {
  type: string;
  name: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface DefinitionResult {
  found: boolean;
  symbol: string;
  type: string;
  startLine: number;
  endLine: number;
  text: string;
  boundaryLine?: number;
}

export interface ImportEdge {
  file: string;
  targetFile: string;
  importNames: string[];
}

export interface DependencyEdge {
  source: string;
  target: string;
  importNames: string[];
  depth: number;
}

export interface DependencyResult {
  root: string;
  depth: number;
  direction: 'inbound' | 'outbound' | 'both';
  edges: DependencyEdge[];
}

export interface MapReduceResult {
  summary: string;
  chunkCount: number;
}
