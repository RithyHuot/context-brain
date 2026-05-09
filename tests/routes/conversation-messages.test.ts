import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../../src/app.js';
import { getDb, closeDb, resetDb } from '../../src/db/index.js';
import { resetConfig } from '../../src/config.js';
import { resetPipeline } from '../../src/routes/collection-pipeline.js';
import {
  conversations,
  conversationMessages,
  collections,
} from '../../src/db/schema.js';
import type { FastifyInstance } from 'fastify';
import type { SpawnOptions } from '../../src/chat/types.js';

const TEST_DB_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54320/context_brain_test';
const TEST_REDIS_URL =
  process.env.REDIS_URL ?? 'redis://localhost:56379';

// Give the provider chain a resolvable binary path so it attempts spawning.
// The actual binary doesn't need to exist because spawnCli is also mocked.
vi.mock('../../src/chat/cli-resolver.js', () => ({
  resolveAllProviders: vi.fn(() => ({ claude: '/mock/claude', ollama: null, gemini: null })),
  resolveBinary: vi.fn(() => '/mock/claude'),
}));

// Mock OllamaClient.generate so the query rewriter resolves without a live Ollama server.
// Exposed as a module-level spy so individual tests can assert call count.
export const mockOllamaGenerate = vi.fn().mockResolvedValue({ model: 'phi4-mini', response: 'rewritten search query' });
vi.mock('../../src/embedding/ollama-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/embedding/ollama-client.js')>();
  return {
    ...actual,
    OllamaClient: class MockOllamaClient {
      generate = mockOllamaGenerate;
    },
  };
});

// Mock spawnCli to emit valid Claude JSON output and succeed — no real subprocess needed.
// The route uses parseJsonProviderOutput() for Claude (JSON mode), so the mock must emit
// a valid Claude CLI envelope: {"type":"result","subtype":"success","is_error":false,"result":"..."}.
const MOCK_CLAUDE_OUTPUT = '{"type":"result","subtype":"success","is_error":false,"result":"Hello world"}';
vi.mock('../../src/chat/cli-spawner.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/chat/cli-spawner.js')>();
  return {
    ...actual,
    spawnCli: vi.fn().mockImplementation(async (opts: SpawnOptions) => {
      opts.onStdoutLine?.(MOCK_CLAUDE_OUTPUT);
      return { exitCode: 0, stdout: MOCK_CLAUDE_OUTPUT, stderr: '' };
    }),
  };
});

let app: FastifyInstance;
let collectionId: string;
let conversationId: string;

beforeAll(async () => {
  process.env.DATABASE_URL = TEST_DB_URL;
  process.env.REDIS_URL = TEST_REDIS_URL;
  app = await buildApp({ logger: false });
  const db = getDb();

  const [col] = await db
    .insert(collections)
    .values({
      name: 'Msg Test Collection',
      embeddingProvider: 'ollama',
      embeddingModel: 'nomic-embed-text-v2-moe',
      embeddingDimensions: 768,
      chunkingConfig: { strategy: 'markdown', maxChunkSize: 1500, overlap: 200, summarizeChunks: false },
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
  await app.close();
  await closeDb();
  resetDb();
  resetConfig();
  resetPipeline();
});

beforeEach(async () => {
  await getDb().delete(conversationMessages);
  mockOllamaGenerate.mockClear();
});

describe('POST /api/conversations/:id/messages', () => {
  it('returns 404 for non-UUID conversation id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/conversations/not-a-uuid/messages',
      payload: { content: 'hello' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 for unknown conversation id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/conversations/00000000-0000-0000-0000-000000000000/messages',
      payload: { content: 'hello' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('returns 400 when content is empty', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: '   ' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when content is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('streams SSE events and persists both messages', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'What does foo do?' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const raw = res.payload;
    expect(raw).toContain('event: chat:sources');
    expect(raw).toContain('event: chat:chunk');
    expect(raw).toContain('event: chat:done');

    // Both user + assistant messages persisted
    const db = getDb();
    const msgs = await db.query.conversationMessages.findMany({
      where: (t, { eq }) => eq(t.conversationId, conversationId),
      orderBy: (t, { asc }) => [asc(t.createdAt)],
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]?.role).toBe('user');
    expect(msgs[0]?.content).toBe('What does foo do?');
    expect(msgs[1]?.role).toBe('assistant');
    expect(msgs[1]?.content).toBe('Hello world');
  });

  it('does NOT call query rewriter on first turn (no prior messages)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'first ever question' },
    });

    expect(res.statusCode).toBe(200);
    // priorMessages is empty on the first turn — rewriteQuery must not be called
    expect(mockOllamaGenerate).not.toHaveBeenCalled();
  });

  it('includes prior messages in history (multi-turn)', async () => {
    const db = getDb();
    // Insert prior exchange
    await db.insert(conversationMessages).values([
      { conversationId, role: 'user', content: 'first question' },
      { conversationId, role: 'assistant', content: 'first answer' },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'follow-up question' },
    });

    expect(res.statusCode).toBe(200);
    // 4 total: 2 prior + user + assistant
    const msgs = await db.query.conversationMessages.findMany({
      where: (t, { eq }) => eq(t.conversationId, conversationId),
    });
    expect(msgs).toHaveLength(4);
  });

  // ── Issue 21A: query rewriter is called on turn 2+ ─────────────────────────

  it('calls query rewriter on turn 2 and stream still completes with chat:done', async () => {
    const db = getDb();
    // Insert prior exchange (makes this turn 2)
    await db.insert(conversationMessages).values([
      { conversationId, role: 'user', content: 'first question' },
      { conversationId, role: 'assistant', content: 'first answer' },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'follow-up question' },
    });

    expect(res.statusCode).toBe(200);
    // Rewriter must have been called because priorMessages is non-empty
    expect(mockOllamaGenerate).toHaveBeenCalledOnce();
    // SSE stream must complete normally despite the rewrite step
    expect(res.payload).toContain('event: chat:done');
  });

  // ── Issue 21B: rewrite failure falls back gracefully ───────────────────────

  it('falls back gracefully when query rewriter rejects and still produces chat:done', async () => {
    const db = getDb();
    // Insert prior exchange so the rewriter is triggered
    await db.insert(conversationMessages).values([
      { conversationId, role: 'user', content: 'first question' },
      { conversationId, role: 'assistant', content: 'first answer' },
    ]);

    // Make Ollama generate reject — simulates phi4-mini timeout or unavailability
    mockOllamaGenerate.mockRejectedValueOnce(new Error('Ollama rewrite failed'));

    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'follow-up despite rewrite failure' },
    });

    expect(res.statusCode).toBe(200);
    // Stream must complete — rewrite failure must NOT kill the conversation
    expect(res.payload).toContain('event: chat:done');
    // Retrieval still happened — sources event must be present
    expect(res.payload).toContain('event: chat:sources');
  });

  // ── queryExpansionEnabled per-request override ────────────────────────────

  it('skips query rewriter on turn 2 when contextConfig.queryExpansionEnabled is false', async () => {
    const db = getDb();
    await db.insert(conversationMessages).values([
      { conversationId, role: 'user', content: 'first question' },
      { conversationId, role: 'assistant', content: 'first answer' },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'follow-up question', contextConfig: { queryExpansionEnabled: false } },
    });

    expect(res.statusCode).toBe(200);
    // queryExpansionEnabled: false must suppress rewriting even on turn 2
    expect(mockOllamaGenerate).not.toHaveBeenCalled();
    expect(res.payload).toContain('event: chat:done');
  });

  // ── Issue 21C: chat:error emitted on spawn failure ──────────────────────────

  it('emits chat:error event when the provider spawn throws', async () => {
    const { spawnCli } = await import('../../src/chat/cli-spawner.js');
    const spawnMock = vi.mocked(spawnCli);
    // Override the spawn mock for this test only
    spawnMock.mockRejectedValueOnce(new Error('spawn ENOENT'));

    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/messages`,
      payload: { content: 'trigger spawn failure' },
    });

    // Status is 200 (SSE stream opened before failure)
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    // A chat:error event must be present
    expect(res.payload).toContain('event: chat:error');
    const errorDataMatch = res.payload.match(/event: chat:error\s*\ndata: (.+)/);
    expect(errorDataMatch).toBeTruthy();
    const errorPayload = JSON.parse(errorDataMatch![1]!);
    expect(errorPayload).toHaveProperty('error');
  });
});

describe('GET /api/conversations/:id/messages', () => {
  it('returns messages in chronological order', async () => {
    const db = getDb();
    await db.insert(conversationMessages).values([
      { conversationId, role: 'user', content: 'first' },
      { conversationId, role: 'assistant', content: 'second' },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: `/api/conversations/${conversationId}/messages`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data[0].content).toBe('first');
    expect(body.data[1].content).toBe('second');
  });

  it('returns 404 for unknown conversation', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/conversations/00000000-0000-0000-0000-000000000000/messages',
    });
    expect(res.statusCode).toBe(404);
  });
});
