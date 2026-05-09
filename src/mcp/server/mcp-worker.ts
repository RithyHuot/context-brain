import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  parseJsonRpcMessage,
  serializeResponse,
  serializeError,
  type JsonRpcMessage,
} from './json-rpc.js';
import { createToolRegistry, type ToolRegistry } from '../tools/registry.js';
import { workspaceInfo } from '../tools/workspace-info.js';
import { GrammarLoader } from '../../ingestion/tree-sitter/loader.js';
import { resolveCollection } from './collection-resolver.js';
import type {
  McpToolCallParams,
  McpToolCallResult,
} from '../types.js';

export interface WriterSink {
  write: (msg: string) => void;
}

/**
 * Resolve the effective workspace + grammarsDir + optional collectionId
 * from `initialize` params and process env, in this precedence order:
 *
 *   1. `params.collectionId` + `params.apiUrl`  — programmatic callers
 *      (our own internal pool can opt in; most use repoPath directly).
 *   2. `process.env.CB_COLLECTION_ID` + `process.env.CB_API_URL` — the
 *      path real external MCP clients take, since they don't let users
 *      forge extra `initialize` params. Configured in the user's
 *      `~/.claude/settings.json` via an `"env": {...}` block.
 *   3. `params.repoPath` — legacy internal McpPool path. Kept working
 *      so existing callers (the HTTP gateway, internal chat routes)
 *      don't regress. No collectionId is available here; SQLite index
 *      lookup falls back to basename matching.
 *   4. `process.env.CB_WORKSPACE_ROOT` — legacy env escape hatch,
 *      same semantics as params.repoPath.
 *
 * When none of (1–4) applies, initialize fails with a message that
 * points the operator at the external-setup doc.
 *
 * `grammarsDir` has its own precedence: params.grammarsDir >
 * process.env.GRAMMARS_DIR > the default `~/.context-brain/grammars`.
 */
interface ResolvedConfig {
  repoPath: string;
  grammarsDir: string;
  collectionId: string | null;
}

async function resolveInitializeConfig(
  params: Record<string, unknown> | undefined,
): Promise<ResolvedConfig> {
  const grammarsDir =
    (typeof params?.grammarsDir === 'string' && params.grammarsDir) ||
    process.env.GRAMMARS_DIR ||
    join(homedir(), '.context-brain', 'grammars');

  // (1) collectionId via params
  const paramsCollectionId = typeof params?.collectionId === 'string' ? params.collectionId : null;
  const paramsApiUrl = typeof params?.apiUrl === 'string' ? params.apiUrl : null;
  if (paramsCollectionId && paramsApiUrl) {
    const resolved = await resolveCollection({ collectionId: paramsCollectionId, apiUrl: paramsApiUrl });
    return { repoPath: resolved.sourcePath, grammarsDir, collectionId: paramsCollectionId };
  }

  // (2) collectionId via env — the primary external path
  const envCollectionId = process.env.CB_COLLECTION_ID;
  const envApiUrl = process.env.CB_API_URL;
  if (envCollectionId && envApiUrl) {
    const resolved = await resolveCollection({ collectionId: envCollectionId, apiUrl: envApiUrl });
    return { repoPath: resolved.sourcePath, grammarsDir, collectionId: envCollectionId };
  }

  // (3) params.repoPath — legacy internal path (McpPool uses this).
  if (typeof params?.repoPath === 'string' && params.repoPath) {
    return { repoPath: params.repoPath, grammarsDir, collectionId: null };
  }

  // (4) env CB_WORKSPACE_ROOT — legacy env escape hatch.
  if (process.env.CB_WORKSPACE_ROOT) {
    return { repoPath: process.env.CB_WORKSPACE_ROOT, grammarsDir, collectionId: null };
  }

  throw new Error(
    'MCP worker missing workspace configuration. Set CB_COLLECTION_ID and ' +
      'CB_API_URL in your MCP server env (primary), or CB_WORKSPACE_ROOT for a ' +
      'filesystem-only setup. See docs/mcp-claude-code-setup.md.',
  );
}

export class McpWorkerHandler {
  private sink: WriterSink;
  private _workspacePath: string | null = null;
  private _collectionId: string | null = null;
  private _language: string = 'unknown';
  private _manifest: Record<string, unknown> = {};
  private toolRegistry: ToolRegistry | null = null;
  private _grammarLoader: GrammarLoader | null = null;

  constructor(sink: WriterSink) {
    this.sink = sink;
  }

  get workspacePath(): string | null {
    return this._workspacePath;
  }

  /** Collection this session is bound to — null when running in legacy
   *  repoPath-only mode. Exposed primarily for tests. */
  get collectionId(): string | null {
    return this._collectionId;
  }

  async handleMessage(raw: string): Promise<void> {
    let parsed: JsonRpcMessage;

    try {
      parsed = parseJsonRpcMessage(raw);
    } catch {
      this.sink.write(serializeError(null, -32700, 'Parse error'));
      return;
    }

    const method = 'method' in parsed ? (parsed.method as string) : undefined;
    const rawId = 'id' in parsed ? parsed.id : undefined;

    // Notification (no id field) — handle and don't respond
    if (rawId === undefined) {
      if (method === 'reset') {
        this.handleReset();
      }
      return;
    }

    // id: null or unexpected type is invalid per JSON-RPC 2.0 §4
    if (rawId === null || (typeof rawId !== 'string' && typeof rawId !== 'number')) {
      this.sink.write(serializeError(null, -32600, 'Invalid Request'));
      return;
    }

    const id = rawId as number | string;

    // Request (has id) — must respond
    const params = 'params' in parsed ? parsed.params as Record<string, unknown> : undefined;
    switch (method) {
      case 'initialize':
        await this.handleInitialize(id, params);
        break;
      case 'tools/call':
        await this.handleToolCall(id, params as unknown as McpToolCallParams);
        break;
      default:
        this.sink.write(serializeError(id, -32601, `Method not found: ${method}`));
    }
  }

  private async handleInitialize(
    id: number | string,
    params: Record<string, unknown> | undefined,
  ): Promise<void> {
    let resolved: ResolvedConfig;
    try {
      resolved = await resolveInitializeConfig(params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.sink.write(serializeError(id, -32000, message));
      return;
    }

    this._workspacePath = resolved.repoPath;
    this._collectionId = resolved.collectionId;
    this._grammarLoader = new GrammarLoader(resolved.grammarsDir);
    const info = await workspaceInfo(resolved.repoPath);
    this._language = info.language;
    this._manifest = info.manifest;
    this.toolRegistry = createToolRegistry(
      resolved.repoPath,
      this._grammarLoader,
      resolved.collectionId,
    );

    this.sink.write(
      serializeResponse(id, {
        repoPath: this._workspacePath,
        grammarsDir: resolved.grammarsDir,
        collectionId: this._collectionId,
        language: this._language,
        manifest: this._manifest,
      }),
    );
  }

  private handleReset(): void {
    this._workspacePath = null;
    this._collectionId = null;
    this._language = 'unknown';
    this._manifest = {};
    this.toolRegistry = null;
    this._grammarLoader = null;
  }

  private async handleToolCall(
    id: number | string,
    params: McpToolCallParams,
  ): Promise<void> {
    if (!this._workspacePath || !this.toolRegistry) {
      this.sink.write(
        serializeError(id, -32000, 'Workspace not initialized. Send initialize first.'),
      );
      return;
    }

    const handler = this.toolRegistry.get(params.name);
    if (!handler) {
      this.sink.write(
        serializeError(id, -32000, `Unknown tool: ${params.name}`),
      );
      return;
    }

    try {
      const result = await handler(params.arguments);
      const mcpResult: McpToolCallResult = {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
      this.sink.write(serializeResponse(id, mcpResult));
    } catch (err) {
      // Tool *execution* failure (ENOENT, validation, runtime) — return as an
      // MCP tool result with isError:true so the model sees actionable feedback
      // and can retry, not as a JSON-RPC error that bubbles up to the transport.
      const message = err instanceof Error ? err.message : String(err);
      const mcpResult: McpToolCallResult = {
        content: [{ type: 'text', text: message }],
        isError: true,
      };
      this.sink.write(serializeResponse(id, mcpResult));
    }
  }

}

// ---- Entry point when run as child process ----
const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('mcp-worker.js') || process.argv[1].endsWith('mcp-worker.ts'));

if (isMainModule) {
  const handler = new McpWorkerHandler({
    write: (msg: string) => process.stdout.write(msg + '\n'),
  });

  let buffer = '';
  let processing: Promise<void> = Promise.resolve();
  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', (chunk: string) => {
    processing = processing
      .then(async () => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed) {
            await handler.handleMessage(trimmed);
          }
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(`MCP worker stdin processing error: ${message}\n`);
      });
  });
}
