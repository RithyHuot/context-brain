import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { collections } from '../../db/schema.js';
import type { Database } from '../../db/index.js';
import type { McpPool } from '../pool/mcp-pool.js';
import { verifyToken } from './gateway-auth.js';
import { SessionStore } from './session-store.js';
import { TOOL_DESCRIPTORS, isKnownTool } from './tool-schemas.js';
import { validatePath, PathValidationError } from '../validation/path-validator.js';
import { logger } from '../../lib/logger.js';
import type { McpToolCallResult } from '../types.js';

/**
 * HTTP MCP gateway — lets an external MCP client (namely Claude Code during
 * a chat turn) reach our 8 workspace tools scoped to a specific collection.
 *
 * Route: `POST /mcp/:collectionId/rpc`
 *   Body:    JSON-RPC 2.0 message (request or notification).
 *   Headers:
 *     `X-MCP-Token`       — per-turn HMAC token; required. Bound to `:collectionId`.
 *     `Mcp-Session-Id`    — required on all requests except the session's own
 *                           `initialize`. Gateway mints it on initialize, echoes
 *                           it as a response header.
 *   Responses: JSON-RPC 2.0 response, or 204 for notifications.
 *
 * Collection isolation — the trust boundary
 * ─────────────────────────────────────────
 *   1. `:collectionId` in the URL is the sole source of truth for which
 *      workspace this session touches. The gateway looks up `sourcePath`
 *      from the DB — Claude (or any client) never chooses the workspace root.
 *   2. The HMAC token is bound to a specific collection; a token minted for
 *      collection A cannot be replayed against B's URL.
 *   3. A session ID is pinned to its collection at creation and refused if
 *      reused on a different collection's URL.
 *   4. All filesystem-path arguments pass through `validatePath()` against
 *      the session's `sourcePath`, so `../` traversal into a sibling
 *      collection is rejected server-side.
 */

interface JsonRpcBase {
  jsonrpc: '2.0';
}
interface JsonRpcRequest extends JsonRpcBase {
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}
interface JsonRpcNotification extends JsonRpcBase {
  method: string;
  params?: Record<string, unknown>;
}
type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification;

export interface GatewayDeps {
  db: Database;
  pool: McpPool;
  tokenSecret: string;
  tokenTtlMs: number;
  sessionIdleMs: number;
}

// MCP protocol version we advertise. Matches the `2025-06-18` revision
// which is what Claude Code currently negotiates; clients may re-negotiate.
const MCP_PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'context-brain', version: '0.1.0' };

const TOKEN_HEADER = 'x-mcp-token';
const SESSION_HEADER = 'mcp-session-id';

// Cap for any single arg value rendered into the per-tool log line. Keeps the
// log readable when callers pass long `context` blobs to map_reduce_context.
const MAX_LOGGED_ARG_LEN = 200;
// Keys we render verbatim (truncated). Other keys are reduced to their type
// and a length / count summary so secrets-shaped strings don't get echoed.
const LOGGED_ARG_KEYS = new Set([
  'symbolName',
  'symbol',
  'path',
  'file',
  'scopeFile',
  'startLine',
  'endLine',
  'depth',
  'direction',
  'targetLine',
  'model',
]);

function summarizeToolArgs(args: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (LOGGED_ARG_KEYS.has(k)) {
      if (typeof v === 'string' && v.length > MAX_LOGGED_ARG_LEN) {
        summary[k] = `${v.slice(0, MAX_LOGGED_ARG_LEN)}…(+${v.length - MAX_LOGGED_ARG_LEN})`;
      } else {
        summary[k] = v;
      }
    } else if (typeof v === 'string') {
      summary[k] = `<string len=${v.length}>`;
    } else if (Array.isArray(v)) {
      summary[k] = `<array len=${v.length}>`;
    } else {
      summary[k] = `<${typeof v}>`;
    }
  }
  return summary;
}

function logToolCall(args: {
  collectionId: string;
  sessionId: string;
  tool: string;
  args: Record<string, unknown>;
  result: McpToolCallResult;
  durationMs: number;
}): void {
  const isError = args.result.isError === true;
  const contentBytes = args.result.content.reduce(
    (n, block) => n + (block.text?.length ?? 0),
    0,
  );
  // First content block, head only — usually plenty to confirm "find_symbol
  // returned []" vs "returned 17 hits" without dumping kilobytes per line.
  const firstBlock = args.result.content[0]?.text ?? '';
  const previewSrc = isError ? firstBlock : firstBlock.slice(0, 120);
  logger.info(
    {
      collectionId: args.collectionId,
      sessionId: args.sessionId,
      tool: args.tool,
      args: summarizeToolArgs(args.args),
      durationMs: args.durationMs,
      isError,
      contentBlocks: args.result.content.length,
      contentBytes,
      preview: previewSrc,
    },
    'mcp-gateway tool call',
  );
}

export async function mcpHttpGatewayPlugin(
  app: FastifyInstance,
  deps: GatewayDeps,
): Promise<void> {
  const sessions = new SessionStore({ pool: deps.pool, idleMs: deps.sessionIdleMs });

  app.addHook('onClose', async () => {
    await sessions.closeAll();
  });

  app.post<{ Params: { collectionId: string }; Body: JsonRpcMessage }>(
    '/mcp/:collectionId/rpc',
    async (request, reply) => {
      const { collectionId } = request.params;

      // ── Authn ────────────────────────────────────────────────────────────
      const token = request.headers[TOKEN_HEADER];
      if (typeof token !== 'string' || !token) {
        return reply.status(401).send({ error: 'Missing X-MCP-Token header' });
      }
      const authResult = verifyToken(token, collectionId, deps.tokenSecret);
      if (!authResult.ok) {
        logger.warn(
          { collectionId, reason: authResult.reason },
          'mcp-gateway rejected request — invalid token',
        );
        return reply.status(401).send({ error: `Invalid token: ${authResult.reason}` });
      }

      // ── Parse JSON-RPC envelope ──────────────────────────────────────────
      const msg = request.body;
      if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return reply.status(400).send({
          jsonrpc: '2.0',
          id: (msg as JsonRpcRequest)?.id ?? null,
          error: { code: -32600, message: 'Invalid JSON-RPC message' },
        });
      }

      const isRequest = 'id' in msg && msg.id !== undefined && msg.id !== null;
      const requestId = isRequest ? (msg as JsonRpcRequest).id : null;

      // ── Collection lookup (always — token valid ≠ collection exists) ─────
      const collection = await deps.db.query.collections.findFirst({
        where: eq(collections.id, collectionId),
      });
      if (!collection) {
        if (!isRequest) return reply.status(204).send();
        return reply.status(404).send({
          jsonrpc: '2.0',
          id: requestId,
          error: { code: -32001, message: `Collection ${collectionId} not found` },
        });
      }
      if (!collection.sourcePath) {
        if (!isRequest) return reply.status(204).send();
        return reply.status(400).send({
          jsonrpc: '2.0',
          id: requestId,
          error: {
            code: -32002,
            message: `Collection ${collectionId} has no sourcePath — MCP tools unavailable`,
          },
        });
      }

      const sessionIdHeader = request.headers[SESSION_HEADER];
      const rawSessionId = typeof sessionIdHeader === 'string' ? sessionIdHeader : undefined;

      // ── Method dispatch ──────────────────────────────────────────────────
      try {
        if (msg.method === 'initialize') {
          // Create a new session pinned to this collection's workspace.
          const record = await sessions.create(collectionId, collection.sourcePath);
          reply.header(SESSION_HEADER, record.sessionId);
          return reply.status(200).send({
            jsonrpc: '2.0',
            id: requestId,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: { tools: { listChanged: false } },
              serverInfo: SERVER_INFO,
            },
          });
        }

        if (msg.method === 'notifications/initialized') {
          // Notification — no body response.
          return reply.status(204).send();
        }

        // Every remaining method needs a live session pinned to this collection.
        if (!rawSessionId) {
          return reply.status(400).send({
            jsonrpc: '2.0',
            id: requestId,
            error: { code: -32600, message: 'Mcp-Session-Id header required' },
          });
        }
        const record = sessions.getAndTouch(rawSessionId, collectionId);
        if (!record) {
          // "Session not found for this collection" — refuse without leaking
          // whether the ID exists on a different collection.
          return reply.status(401).send({
            jsonrpc: '2.0',
            id: requestId,
            error: { code: -32003, message: 'Invalid or expired session for this collection' },
          });
        }

        if (msg.method === 'tools/list') {
          return reply.status(200).send({
            jsonrpc: '2.0',
            id: requestId,
            result: { tools: TOOL_DESCRIPTORS },
          });
        }

        if (msg.method === 'tools/call') {
          const params = (msg.params ?? {}) as { name?: unknown; arguments?: unknown };
          const toolName = typeof params.name === 'string' ? params.name : null;
          const args =
            params.arguments && typeof params.arguments === 'object'
              ? (params.arguments as Record<string, unknown>)
              : {};
          if (!toolName || !isKnownTool(toolName)) {
            return reply.status(200).send({
              jsonrpc: '2.0',
              id: requestId,
              error: { code: -32601, message: `Unknown tool: ${toolName}` },
            });
          }

          // Second trust boundary — workspace-relative path args pass through
          // validatePath so a malicious client can't reach collection B's tree
          // via `../`, even if it somehow got a valid session on A.
          //
          // We surface the failure as an `isError:true` MCP tool result rather
          // than a JSON-RPC error so it lands in the same lane as ENOENT and
          // other tool failures. Path validation is a recoverable input
          // problem (the model can retry with a workspace-relative path),
          // not a transport-level protocol error.
          for (const key of ['path', 'file', 'scopeFile']) {
            const v = args[key];
            if (typeof v === 'string') {
              try {
                validatePath(v, record.sourcePath);
              } catch (err) {
                const message =
                  err instanceof PathValidationError ? err.message : 'Invalid path';
                const validationResult: McpToolCallResult = {
                  content: [
                    {
                      type: 'text',
                      text:
                        `Tool ${toolName} rejected arg "${key}": ${message}. ` +
                        `Pass a path relative to the collection workspace root (no leading "/", no "../" traversal).`,
                    },
                  ],
                  isError: true,
                };
                logToolCall({
                  collectionId,
                  sessionId: record.sessionId,
                  tool: toolName,
                  args,
                  result: validationResult,
                  durationMs: 0,
                });
                return reply.status(200).send({
                  jsonrpc: '2.0',
                  id: requestId,
                  result: validationResult,
                });
              }
            }
          }

          const startedAt = Date.now();
          const toolResult = await deps.pool.dispatchToolCall(record.slotHandle, toolName, args);
          logToolCall({
            collectionId,
            sessionId: record.sessionId,
            tool: toolName,
            args,
            result: toolResult,
            durationMs: Date.now() - startedAt,
          });
          return reply.status(200).send({
            jsonrpc: '2.0',
            id: requestId,
            result: toolResult,
          });
        }

        // Unknown method — JSON-RPC method_not_found.
        if (!isRequest) return reply.status(204).send();
        return reply.status(200).send({
          jsonrpc: '2.0',
          id: requestId,
          error: { code: -32601, message: `Method not found: ${msg.method}` },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Internal error';
        logger.error(
          { collectionId, method: msg.method, err },
          'mcp-gateway request failed with internal error',
        );
        if (!isRequest) return reply.status(204).send();
        return reply.status(500).send({
          jsonrpc: '2.0',
          id: requestId,
          error: { code: -32603, message },
        });
      }
    },
  );
}

// Re-export the session store so tests can introspect it.
export { SessionStore } from './session-store.js';
