import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mcpHttpGatewayPlugin } from '../../../src/mcp/gateway/mcp-http-gateway.js';
import { mintToken } from '../../../src/mcp/gateway/gateway-auth.js';
import type { McpPool, PoolHandle } from '../../../src/mcp/pool/mcp-pool.js';
import type { McpToolCallResult } from '../../../src/mcp/types.js';

// Suppress logger noise in test output. `loggerSpy` is hoisted alongside the
// vi.mock factory so the per-tool-call logging test below can assert structured
// fields without pulling in a real pino instance. (Plain top-level consts can't
// be used inside a vi.mock factory because mocks are hoisted above them.)
const { loggerSpy } = vi.hoisted(() => ({
  loggerSpy: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../../src/lib/logger.js', () => ({
  logger: loggerSpy,
}));

const SECRET = 'gateway-integration-test-secret';
const TOKEN_TTL_MS = 60_000;
const SESSION_IDLE_MS = 60_000;

const COLLECTION_A = '11111111-1111-1111-1111-111111111111';
const COLLECTION_B = '22222222-2222-2222-2222-222222222222';
const SOURCE_PATH_A = '/tmp/fixture-a';
const SOURCE_PATH_B = '/tmp/fixture-b';

/**
 * Mock pool that records acquire/release/dispatch calls and returns a distinct
 * PoolHandle per acquire. When `poolSize` is 1, the SAME slot index is returned
 * on successive acquires — which is what the isolation test exercises.
 */
function makeMockPool(opts: {
  poolSize?: number;
  dispatchResult?: (toolName: string, args: Record<string, unknown>) => McpToolCallResult;
} = {}): McpPool & {
  acquireCalls: string[];
  releaseCalls: number;
  dispatchCalls: Array<{ slotIndex: number; toolName: string; args: Record<string, unknown> }>;
} {
  const poolSize = opts.poolSize ?? 4;
  const acquireCalls: string[] = [];
  let releaseCalls = 0;
  const dispatchCalls: Array<{ slotIndex: number; toolName: string; args: Record<string, unknown> }> = [];
  let nextSlot = 0;
  const availableSlots: number[] = [];

  const mock = {
    acquire: vi.fn(async (workspacePath: string): Promise<PoolHandle> => {
      acquireCalls.push(workspacePath);
      const slotIndex = availableSlots.length > 0
        ? availableSlots.shift()!
        : (nextSlot < poolSize ? nextSlot++ : 0);
      return { slotIndex };
    }),
    release: vi.fn(async (handle: PoolHandle): Promise<void> => {
      releaseCalls++;
      availableSlots.push(handle.slotIndex);
    }),
    dispatchToolCall: vi.fn(
      async (handle: PoolHandle, toolName: string, args: Record<string, unknown>): Promise<McpToolCallResult> => {
        dispatchCalls.push({ slotIndex: handle.slotIndex, toolName, args });
        const result = opts.dispatchResult?.(toolName, args) ?? {
          content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, slotIndex: handle.slotIndex }) }],
        };
        return result;
      },
    ),
  } as unknown as McpPool;

  return Object.assign(mock, { acquireCalls, get releaseCalls() { return releaseCalls; }, dispatchCalls });
}

function makeMockDb(collections: Array<{ id: string; sourcePath: string | null }>) {
  return {
    query: {
      collections: {
        findFirst: vi.fn(async ({ where }: { where: unknown }) => {
          // Drizzle's `where: eq(collections.id, value)` is opaque here — but
          // since tests only query by ID and we control the inputs, we can
          // treat it as an id lookup via a side channel. We stash the id on
          // the where object's symbol to keep this simple:
          const id = (where as { __testId?: string }).__testId;
          return collections.find((c) => c.id === id) ?? undefined;
        }),
      },
    },
  };
}

/**
 * Patch `eq(collections.id, value)` at the module level so the mocked DB can
 * inspect which id was requested. Drizzle's real `eq()` returns an opaque
 * SQL builder object; here we intercept so tests don't need a live DB.
 */
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return {
    ...actual,
    eq: (_col: unknown, val: unknown) => ({ __testId: val }),
  };
});

async function buildTestApp(
  pool: McpPool,
  collectionsFixture: Array<{ id: string; sourcePath: string | null }>,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const db = makeMockDb(collectionsFixture) as unknown as import('../../../src/db/index.js').Database;
  await app.register(async (instance) => {
    await mcpHttpGatewayPlugin(instance, {
      db,
      pool,
      tokenSecret: SECRET,
      tokenTtlMs: TOKEN_TTL_MS,
      sessionIdleMs: SESSION_IDLE_MS,
    });
  });
  await app.ready();
  return app;
}

function initPayload(id = 1) {
  return {
    jsonrpc: '2.0' as const,
    id,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '0.0.0' },
    },
  };
}

describe('MCP HTTP gateway', () => {
  let pool: ReturnType<typeof makeMockPool>;
  let app: FastifyInstance;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('authentication', () => {
    beforeEach(async () => {
      pool = makeMockPool();
      app = await buildTestApp(pool, [
        { id: COLLECTION_A, sourcePath: SOURCE_PATH_A },
      ]);
    });

    it('rejects a request missing the token header', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        payload: initPayload(),
      });
      expect(res.statusCode).toBe(401);
    });

    it('rejects a token signed for a different collection', async () => {
      const token = mintToken({
        collectionId: COLLECTION_B,
        secret: SECRET,
        ttlMs: TOKEN_TTL_MS,
      });
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': token },
        payload: initPayload(),
      });
      expect(res.statusCode).toBe(401);
    });

    it('rejects an expired token', async () => {
      const token = mintToken({
        collectionId: COLLECTION_A,
        secret: SECRET,
        ttlMs: -1_000, // already expired
      });
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': token },
        payload: initPayload(),
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('initialize → session minting', () => {
    beforeEach(async () => {
      pool = makeMockPool();
      app = await buildTestApp(pool, [
        { id: COLLECTION_A, sourcePath: SOURCE_PATH_A },
        { id: COLLECTION_B, sourcePath: null }, // collection exists but not indexable
        // COLLECTION that doesn't exist at all exercises the 404 path
      ]);
    });

    it('returns an MCP initialize response and mints a session ID', async () => {
      const token = mintToken({ collectionId: COLLECTION_A, secret: SECRET, ttlMs: TOKEN_TTL_MS });
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': token },
        payload: initPayload(),
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.result.protocolVersion).toBe('2025-06-18');
      expect(body.result.capabilities.tools).toBeDefined();
      expect(body.result.serverInfo.name).toBe('context-brain');
      expect(res.headers['mcp-session-id']).toBeTruthy();

      // Pool was acquired with the collection's sourcePath — NOT with anything
      // Claude could forge in the request body.
      expect(pool.acquireCalls).toEqual([SOURCE_PATH_A]);
    });

    it('returns 404 when the collection does not exist', async () => {
      const unknownId = '99999999-9999-9999-9999-999999999999';
      const token = mintToken({ collectionId: unknownId, secret: SECRET, ttlMs: TOKEN_TTL_MS });
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${unknownId}/rpc`,
        headers: { 'x-mcp-token': token },
        payload: initPayload(),
      });
      expect(res.statusCode).toBe(404);
    });

    it('returns 400 when the collection has no sourcePath (no workspace to scope to)', async () => {
      const token = mintToken({ collectionId: COLLECTION_B, secret: SECRET, ttlMs: TOKEN_TTL_MS });
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_B}/rpc`,
        headers: { 'x-mcp-token': token },
        payload: initPayload(),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toMatch(/sourcePath/);
    });
  });

  describe('tools/list and tools/call with pinned session', () => {
    let sessionA: string;
    let tokenA: string;

    beforeEach(async () => {
      pool = makeMockPool();
      app = await buildTestApp(pool, [
        { id: COLLECTION_A, sourcePath: SOURCE_PATH_A },
      ]);
      tokenA = mintToken({ collectionId: COLLECTION_A, secret: SECRET, ttlMs: TOKEN_TTL_MS });
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA },
        payload: initPayload(),
      });
      sessionA = res.headers['mcp-session-id'] as string;
    });

    it('tools/list returns the 8 known descriptors', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sessionA },
        payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      const names = body.result.tools.map((t: { name: string }) => t.name);
      expect(names).toEqual(expect.arrayContaining([
        'find_symbol', 'chunk_file', 'expand_graph', 'go_to_definition',
        'find_references', 'get_dependencies', 'map_reduce_context', 'workspace_info',
      ]));
    });

    it('tools/call dispatches to the pinned slot', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sessionA },
        payload: {
          jsonrpc: '2.0', id: 3,
          method: 'tools/call',
          params: { name: 'workspace_info', arguments: {} },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(pool.dispatchCalls).toHaveLength(1);
      expect(pool.dispatchCalls[0].toolName).toBe('workspace_info');
    });

    it('logs one structured info line per tools/call with tool, args summary, and isError flag', async () => {
      // The whole reason this exists: when the user reports "find_symbol
      // returned empty", the logs need to either confirm the call happened
      // and returned [] or show the model never called it. Without this we
      // were guessing.
      loggerSpy.info.mockClear();
      await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sessionA },
        payload: {
          jsonrpc: '2.0', id: 31,
          method: 'tools/call',
          params: { name: 'find_symbol', arguments: { symbolName: 'ProductRank' } },
        },
      });

      const matching = loggerSpy.info.mock.calls.find(
        ([fields]) => (fields as { tool?: string }).tool === 'find_symbol',
      );
      expect(matching, 'expected one info log for the find_symbol dispatch').toBeDefined();
      const fields = matching![0] as Record<string, unknown>;
      expect(fields.collectionId).toBe(COLLECTION_A);
      expect(fields.sessionId).toBe(sessionA);
      expect((fields.args as Record<string, unknown>).symbolName).toBe('ProductRank');
      expect(fields.isError).toBe(false);
      expect(typeof fields.durationMs).toBe('number');
    });

    it('forwards isError:true tool results as a 200 with the result envelope (not a 500)', async () => {
      // Pre-fix behavior: handler throw → JSON-RPC error → HTTP 500. That
      // pattern made every chunk_file ENOENT look like a transport failure to
      // Claude. Now the worker returns isError:true; the gateway must pass
      // that through as a normal JSON-RPC result.
      const errorPool = makeMockPool({
        dispatchResult: () => ({
          content: [{ type: 'text' as const, text: 'Cannot read file: foo.go (not found).' }],
          isError: true,
        }),
      });
      const errorApp = await buildTestApp(errorPool, [
        { id: COLLECTION_A, sourcePath: SOURCE_PATH_A },
      ]);
      const initRes = await errorApp.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA },
        payload: initPayload(),
      });
      const sid = initRes.headers['mcp-session-id'] as string;

      const res = await errorApp.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sid },
        payload: {
          jsonrpc: '2.0', id: 32,
          method: 'tools/call',
          params: { name: 'chunk_file', arguments: { path: 'foo.go' } },
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.error).toBeUndefined();
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/not found/);

      // And we logged the failure with isError:true so it's grep-able.
      const logged = loggerSpy.info.mock.calls.find(
        ([fields]) =>
          (fields as { tool?: string; isError?: boolean }).tool === 'chunk_file' &&
          (fields as { isError?: boolean }).isError === true,
      );
      expect(logged, 'expected isError:true to surface in the per-call log').toBeDefined();
    });

    it('tools/call rejects an unknown tool name', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sessionA },
        payload: {
          jsonrpc: '2.0', id: 4,
          method: 'tools/call',
          params: { name: 'Bash', arguments: { cmd: 'ls' } }, // Claude built-in
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().error.code).toBe(-32601);
      expect(pool.dispatchCalls).toHaveLength(0);
    });

    it('tools/call surfaces ../ traversal as an isError:true tool result, not a JSON-RPC error', async () => {
      // Path validation is a *recoverable input* problem (model can retry
      // with a workspace-relative path) — same lane as ENOENT. Returning a
      // JSON-RPC error confuses Claude's MCP client into treating it as a
      // transport failure.
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sessionA },
        payload: {
          jsonrpc: '2.0', id: 5,
          method: 'tools/call',
          params: { name: 'chunk_file', arguments: { path: '../fixture-b/secret.txt' } },
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.error).toBeUndefined();
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/traversal|outside/i);
      // Hint should steer the model toward a workspace-relative retry.
      expect(body.result.content[0].text).toMatch(/relative to the collection workspace/i);
      // Crucially: must NOT have dispatched to the pool — the path never reached
      // the worker.
      expect(pool.dispatchCalls).toHaveLength(0);
    });

    it('non-initialize request without Mcp-Session-Id is rejected', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA },
        payload: { jsonrpc: '2.0', id: 6, method: 'tools/list' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toMatch(/Mcp-Session-Id/);
    });
  });

  describe('collection isolation — the core fence', () => {
    let tokenA: string;
    let tokenB: string;

    beforeEach(async () => {
      // Force pool size 1 so sessions for A and B share a slot; any state
      // leakage would show up here.
      pool = makeMockPool({ poolSize: 1 });
      app = await buildTestApp(pool, [
        { id: COLLECTION_A, sourcePath: SOURCE_PATH_A },
        { id: COLLECTION_B, sourcePath: SOURCE_PATH_B },
      ]);
      tokenA = mintToken({ collectionId: COLLECTION_A, secret: SECRET, ttlMs: TOKEN_TTL_MS });
      tokenB = mintToken({ collectionId: COLLECTION_B, secret: SECRET, ttlMs: TOKEN_TTL_MS });
    });

    it('pool.acquire is called with the URL collection\'s sourcePath, never the other', async () => {
      // Open session for A
      const resA = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA }, payload: initPayload(1),
      });
      expect(resA.statusCode).toBe(200);

      // Open session for B (same slot, since pool size is 1 and A is still open)
      // Actual sequential acquire would block; our mock allows immediate reuse.
      const resB = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_B}/rpc`,
        headers: { 'x-mcp-token': tokenB }, payload: initPayload(2),
      });
      expect(resB.statusCode).toBe(200);

      // The critical assertion: each acquire received the correct source path
      // from its URL's collection. The gateway — not the client — chose the
      // workspace root in both cases.
      expect(pool.acquireCalls).toEqual([SOURCE_PATH_A, SOURCE_PATH_B]);
    });

    it('reusing session A against collection B\'s URL is refused (no cross-collection session reuse)', async () => {
      const resInit = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA }, payload: initPayload(1),
      });
      const sessionA = resInit.headers['mcp-session-id'] as string;
      expect(sessionA).toBeTruthy();

      // Try to use session A on collection B's URL with a valid B token.
      const res = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_B}/rpc`,
        headers: { 'x-mcp-token': tokenB, 'mcp-session-id': sessionA },
        payload: { jsonrpc: '2.0', id: 10, method: 'tools/list' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.message).toMatch(/session/i);
      // Crucially, no tool dispatch happened — the session refusal came first.
      expect(pool.dispatchCalls).toHaveLength(0);
    });

    it('tools/call arg paths are validated against THIS session\'s sourcePath, not the other collection\'s', async () => {
      // Open session A, then try to reach SOURCE_PATH_B via an absolute path.
      const resInit = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA }, payload: initPayload(1),
      });
      const sessionA = resInit.headers['mcp-session-id'] as string;

      const res = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': tokenA, 'mcp-session-id': sessionA },
        payload: {
          jsonrpc: '2.0', id: 20,
          method: 'tools/call',
          params: { name: 'chunk_file', arguments: { path: SOURCE_PATH_B + '/secret.txt' } },
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      // Surfaced as isError:true (recoverable input failure) — the critical
      // assertion is that the worker pool was never asked to touch SOURCE_PATH_B.
      expect(body.error).toBeUndefined();
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/outside|workspace/i);
      expect(pool.dispatchCalls).toHaveLength(0);
    });
  });

  describe('notifications', () => {
    beforeEach(async () => {
      pool = makeMockPool();
      app = await buildTestApp(pool, [
        { id: COLLECTION_A, sourcePath: SOURCE_PATH_A },
      ]);
    });

    it('notifications/initialized returns 204 without a JSON body', async () => {
      const token = mintToken({ collectionId: COLLECTION_A, secret: SECRET, ttlMs: TOKEN_TTL_MS });
      const res = await app.inject({
        method: 'POST', url: `/mcp/${COLLECTION_A}/rpc`,
        headers: { 'x-mcp-token': token },
        payload: { jsonrpc: '2.0', method: 'notifications/initialized' },
      });
      expect(res.statusCode).toBe(204);
    });
  });
});
