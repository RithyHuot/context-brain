//
// End-to-end test for the Claude MCP (stream-json) path through both the
// Ask AI route and the chat messages route. Verifies the route:
//   - selects stream-json output when CLAUDE_MCP_ENABLED + provider=claude
//   - parses each NDJSON line into the correct SSE events
//   - emits chat:tool_call / chat:tool_result / chat:chunk / chat:done
//   - persists the final.text as the assistant message
//   - persists tool calls in conversationMessages.metadata
//
// Runs in a separate file because it enables CLAUDE_MCP_ENABLED globally
// for its app instance — the rest of the conversation-messages tests
// exercise the classic JSON path and must keep the flag off.

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { SpawnOptions } from '../../src/chat/types.js';

const TEST_DB_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54320/context_brain_test';
const TEST_REDIS_URL =
  process.env.REDIS_URL ?? 'redis://localhost:56379';

// Claude binary must resolve so the chain actually spawns it (mocked below).
vi.mock('../../src/chat/cli-resolver.js', () => ({
  resolveAllProviders: vi.fn(() => ({ claude: '/mock/claude', ollama: null, gemini: null })),
  resolveBinary: vi.fn(() => '/mock/claude'),
}));

// Ollama client stub — query rewriter and embedding must not hit the network.
vi.mock('../../src/embedding/ollama-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/embedding/ollama-client.js')>();
  return {
    ...actual,
    OllamaClient: class MockOllamaClient {
      generate = vi.fn().mockResolvedValue({ model: 'phi4-mini', response: 'rewritten' });
    },
  };
});

// Fixture: canonical stream-json NDJSON sequence — same shapes the real
// Claude CLI emits, drawn from `tests/fixtures/claude-stream-json-tool-use.ndjson`.
// Inline here so the test is self-contained and independent of filesystem layout.
const FIXTURE_LINES = [
  '{"type":"system","subtype":"init","session_id":"s","tools":[]}',
  '{"type":"assistant","message":{"content":[{"type":"text","text":"Let me check."}]}}',
  '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"mcp__context-brain__find_symbol","input":{"symbolName":"spawnCli"}}]}}',
  '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_1","content":"[{\\"file\\":\\"src/chat/cli-spawner.ts\\"}]","is_error":false}]}}',
  '{"type":"assistant","message":{"content":[{"type":"text","text":"Found at src/chat/cli-spawner.ts."}]}}',
  '{"type":"result","subtype":"success","is_error":false,"result":"Final answer: spawnCli lives in src/chat/cli-spawner.ts.","usage":{"input_tokens":500,"output_tokens":42}}',
];

// Format-aware spawnCli mock: if the invocation uses stream-json output,
// emit the NDJSON fixture; otherwise emit the legacy JSON envelope used by
// the non-MCP Claude path (not exercised here but kept as a safety net).
vi.mock('../../src/chat/cli-spawner.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/chat/cli-spawner.js')>();
  return {
    ...actual,
    spawnCli: vi.fn().mockImplementation(async (opts: SpawnOptions) => {
      const usesStreamJson = opts.args.includes('stream-json');
      if (usesStreamJson) {
        for (const line of FIXTURE_LINES) opts.onStdoutLine?.(line);
        return { exitCode: 0, stdout: FIXTURE_LINES.join('\n'), stderr: '' };
      }
      const json = '{"type":"result","subtype":"success","is_error":false,"result":"JSON path"}';
      opts.onStdoutLine?.(json);
      return { exitCode: 0, stdout: json, stderr: '' };
    }),
  };
});

let app: FastifyInstance;
let collectionId: string;
let conversationId: string;

// Late imports so the env-var mutations below take effect before any
// module reads process.env.
let getDb: typeof import('../../src/db/index.js').getDb;
let closeDb: typeof import('../../src/db/index.js').closeDb;
let resetDb: typeof import('../../src/db/index.js').resetDb;
let resetConfig: typeof import('../../src/config.js').resetConfig;
let resetPipeline: typeof import('../../src/routes/collection-pipeline.js').resetPipeline;

beforeAll(async () => {
  process.env.DATABASE_URL = TEST_DB_URL;
  process.env.REDIS_URL = TEST_REDIS_URL;
  // The two flags that switch Claude into the MCP sandbox.
  process.env.CLAUDE_MCP_ENABLED = 'true';
  process.env.MCP_GATEWAY_TOKEN_SECRET = 'test-secret-for-mcp-tests-only';

  ({ getDb, closeDb, resetDb } = await import('../../src/db/index.js'));
  ({ resetConfig } = await import('../../src/config.js'));
  ({ resetPipeline } = await import('../../src/routes/collection-pipeline.js'));
  resetConfig();
  resetDb();
  resetPipeline();

  const { buildApp } = await import('../../src/app.js');
  const { conversations, collections } = await import('../../src/db/schema.js');

  app = await buildApp({ logger: false });

  const db = getDb();
  const [col] = await db
    .insert(collections)
    .values({
      name: 'MCP Test Collection',
      embeddingProvider: 'ollama',
      embeddingModel: 'nomic-embed-text-v2-moe',
      embeddingDimensions: 768,
      chunkingConfig: { strategy: 'markdown', maxChunkSize: 1500, overlap: 200, summarizeChunks: false },
      sourcePath: '/tmp/mcp-fixture',
    })
    .returning();
  collectionId = col!.id;

  const [conv] = await db
    .insert(conversations)
    .values({ collectionId, status: 'active' })
    .returning();
  conversationId = conv!.id;
});

afterAll(async () => {
  await app?.close();
  await closeDb?.();
  resetDb?.();
  resetConfig?.();
  resetPipeline?.();
  delete process.env.CLAUDE_MCP_ENABLED;
  delete process.env.MCP_GATEWAY_TOKEN_SECRET;
});

beforeEach(async () => {
  const { conversationMessages } = await import('../../src/db/schema.js');
  await getDb().delete(conversationMessages);
});

describe('POST /api/conversations/:id/messages (Claude MCP stream-json)', () => {
  it('dispatches stream-json events to chat:chunk / chat:tool_call / chat:tool_result and persists final text', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'Where does spawnCli live?' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const raw = res.payload;
    // Each event type from the fixture should land as an SSE event.
    expect(raw).toContain('event: chat:sources');
    expect(raw).toContain('event: chat:chunk');
    expect(raw).toContain('event: chat:tool_call');
    expect(raw).toContain('event: chat:tool_result');
    expect(raw).toContain('event: chat:done');

    // Tool metadata must appear in the SSE payloads.
    expect(raw).toContain('"name":"mcp__context-brain__find_symbol"');
    expect(raw).toContain('"toolCallId":"toolu_1"');

    // The persisted assistant message uses the FINAL text from `result.result`,
    // not the intermediate streamed text chunks — so superseded thinking
    // doesn't end up in the conversation history.
    const { conversationMessages } = await import('../../src/db/schema.js');
    const db = getDb();
    const msgs = await db.query.conversationMessages.findMany({
      where: (t, { eq }) => eq(t.conversationId, conversationId),
      orderBy: (t, { asc }) => [asc(t.createdAt)],
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[1]?.role).toBe('assistant');
    expect(msgs[1]?.content).toBe('Final answer: spawnCli lives in src/chat/cli-spawner.ts.');

    // Tool calls land in metadata for future debugging / UI features.
    const metadata = msgs[1]?.metadata as { toolCalls?: Array<{ id: string; name: string }> } | null;
    expect(metadata?.toolCalls).toBeDefined();
    expect(metadata?.toolCalls).toHaveLength(1);
    expect(metadata?.toolCalls?.[0]?.name).toBe('mcp__context-brain__find_symbol');
  });
});

describe('POST /api/collections/:id/answer (Claude MCP stream-json)', () => {
  it('dispatches stream-json events to answer:chunk / answer:tool_call / answer:tool_result and sources', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/collections/${collectionId}/answer`,
      payload: { query: 'Where does spawnCli live?' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const raw = res.payload;
    expect(raw).toContain('event: answer:chunk');
    expect(raw).toContain('event: answer:tool_call');
    expect(raw).toContain('event: answer:tool_result');
    expect(raw).toContain('event: answer:sources');
    expect(raw).toContain('event: answer:done');
    expect(raw).toContain('"name":"mcp__context-brain__find_symbol"');
  });
});
