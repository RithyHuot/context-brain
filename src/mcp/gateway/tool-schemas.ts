/**
 * MCP tool descriptors served by `tools/list` through the HTTP gateway.
 *
 * The worker's tool registry (`src/mcp/tools/registry.ts`) holds the
 * handlers and knows the argument keys; the MCP protocol additionally
 * needs a JSON Schema per tool so the client (Claude) can infer the
 * argument shape. Keeping the schemas here — not in the worker — lets
 * the worker stay transport-agnostic; the gateway is the MCP-protocol
 * face of the system.
 *
 * If you add / remove / rename an argument on a tool handler, update
 * its schema below as well. Mismatches cause Claude to pass args the
 * handler ignores or misses args the handler requires.
 */

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export const TOOL_DESCRIPTORS: readonly McpToolDescriptor[] = [
  {
    name: 'find_symbol',
    description:
      'Locate a function / class / variable / type definition by exact name. Returns an array of {path, line, column}; ' +
      'an empty array means the symbol does not appear anywhere — not that the call failed. ' +
      'Call this BEFORE chunk_file / expand_graph / go_to_definition to discover real workspace paths instead of guessing filenames.',
    inputSchema: {
      type: 'object',
      properties: {
        symbolName: { type: 'string', description: 'Exact identifier to search for, e.g. "ProductRank".' },
      },
      required: ['symbolName'],
    },
  },
  {
    name: 'chunk_file',
    description:
      'Split a file into AST-aware semantic chunks (function/class boundaries) with a line-based fallback. ' +
      'On ENOENT the error message lists same-extension siblings in the parent directory — read it before retrying. ' +
      'Path must be workspace-relative (no leading "/", no "../").',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Path relative to the collection workspace root, e.g. "pkg/ranking/ranking.go".',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'expand_graph',
    description:
      'Expand the enclosing function / class / block around a given 1-indexed line range, using tree-sitter when available. ' +
      'On ENOENT the error message lists sibling filenames; on no structural match, returns the requested range plus surrounding context.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path.' },
        startLine: { type: 'number', description: '1-based start line.' },
        endLine: { type: 'number', description: '1-based end line (inclusive).' },
      },
      required: ['path', 'startLine', 'endLine'],
    },
  },
  {
    name: 'go_to_definition',
    description:
      'Resolve a symbol reference to its definition using tree-sitter, with a regex fallback. ' +
      '`scopeFile` is the file where the reference appears (workspace-relative). ' +
      '`targetLine` narrows disambiguation when the symbol is defined more than once. ' +
      'On ENOENT for `scopeFile`, the error lists sibling filenames so you can correct the path.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        scopeFile: { type: 'string', description: 'Workspace-relative file containing the reference.' },
        targetLine: { type: 'number', description: 'Optional — line where the reference appears.' },
      },
      required: ['symbol', 'scopeFile'],
    },
  },
  {
    name: 'find_references',
    description:
      'Find files that import a given symbol, via the per-collection SQLite import graph. ' +
      'Errors when no index has been built yet for this collection (run POST /api/collections/:id/index first). ' +
      'Empty array means "the index was queried and found no callers".',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_dependencies',
    description:
      'Trace a file\'s import dependencies up to depth 3 via the per-collection SQLite import graph. ' +
      '`direction` is "inbound" (who imports this file), "outbound" (what this file imports), or "both" (default outbound). ' +
      'Errors when no import-graph index exists; empty `edges` means the file has no edges in the requested direction.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Workspace-relative path.' },
        depth: { type: 'number', description: 'Default 1. Capped at 3.' },
        direction: { type: 'string', enum: ['inbound', 'outbound', 'both'] },
      },
      required: ['file'],
    },
  },
  {
    name: 'map_reduce_context',
    description:
      'Summarize long context using parallel Ollama calls. Useful when the raw context would blow the prompt budget.',
    inputSchema: {
      type: 'object',
      properties: {
        context: {
          description: 'Either a single string or an array of strings to summarize.',
        },
        chunkSize: { type: 'number', description: 'Default 8000 characters per chunk.' },
        concurrency: { type: 'number', description: 'Default 3 parallel calls.' },
        systemPrompt: { type: 'string' },
        model: { type: 'string', description: 'Ollama model name; default phi4-mini.' },
      },
      required: ['context'],
    },
  },
  {
    name: 'workspace_info',
    description:
      'Return the workspace root, detected primary language, and project manifest (package.json, Cargo.toml, go.mod, …).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export const TOOL_NAME_SET: ReadonlySet<string> = new Set(TOOL_DESCRIPTORS.map((t) => t.name));

export function isKnownTool(name: string): boolean {
  return TOOL_NAME_SET.has(name);
}
