import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { sseConfig } from '../config.js';
import { logger } from '../lib/logger.js';
import { AppError } from '../lib/errors.js';

const uuidSchema = z.string().uuid();

function validateUuid(id: string): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw AppError.validation('Invalid UUID format', [
      { path: 'collectionId', message: 'Must be a valid UUID' },
    ]);
  }
  return result.data;
}

interface SSEQuerystring {
  collectionId?: string;
}

// ── Per-collection replay buffer ────────────────────────────────────────────
//
// Per-collection monotonically increasing event ID counter; server
// replays the last `replayBufferSize` events when a client reconnects with a
// `Last-Event-ID` header. IDs are shared across all SSE connections for the
// same collectionId so reconnecting clients receive the correct sequence.

interface ReplayEntry {
  id: number;
  frame: string;
}

interface CollectionBuffer {
  nextId: number;
  entries: ReplayEntry[];
}

const collectionBuffers = new Map<string, CollectionBuffer>();

function getOrCreateBuffer(collectionId: string): CollectionBuffer {
  let buf = collectionBuffers.get(collectionId);
  if (!buf) {
    buf = { nextId: 1, entries: [] };
    collectionBuffers.set(collectionId, buf);
  }
  return buf;
}

function appendToBuffer(buf: CollectionBuffer, id: number, frame: string): void {
  buf.entries.push({ id, frame });
  if (buf.entries.length > sseConfig.replayBufferSize) {
    buf.entries.shift();
  }
}

function getEntriesAfter(buf: CollectionBuffer, lastId: number): ReplayEntry[] {
  return buf.entries.filter((e) => e.id > lastId);
}

/** Reset all in-memory replay buffers. Call in tests after each case. */
export function resetReplayBuffers(): void {
  collectionBuffers.clear();
}

// ── SSE handler ─────────────────────────────────────────────────────────────

export async function handleSSE(
  request: FastifyRequest<{ Querystring: SSEQuerystring }>,
  reply: FastifyReply,
  subscriber: Redis,
): Promise<void> {
  const { collectionId: rawCollectionId } = request.query as SSEQuerystring;

  if (!rawCollectionId) {
    reply.status(400).send({
      error: { code: 'VALIDATION_ERROR', message: 'collectionId query parameter is required' },
    });
    return;
  }

  const collectionId = validateUuid(rawCollectionId);

  reply.header('Content-Type', 'text/event-stream');
  reply.header('Cache-Control', 'no-cache');
  reply.header('Connection', 'keep-alive');
  reply.header('X-Accel-Buffering', 'no');
  reply.hijack();

  const indexChannel = `index:progress:${collectionId}`;
  const chatChannel = `chat:events:${collectionId}`;

  const buf = getOrCreateBuffer(collectionId);

  // ── Replay missed events on reconnect ──────────────────────────────────────
  // Browsers set Last-Event-ID automatically when reconnecting an EventSource.
  const rawLastId = request.headers['last-event-id'];
  if (rawLastId) {
    const lastId = parseInt(rawLastId as string, 10);
    if (!isNaN(lastId)) {
      const missed = getEntriesAfter(buf, lastId);
      for (const entry of missed) {
        reply.raw.write(entry.frame);
      }
      logger.info({ collectionId, lastId, replayed: missed.length }, 'SSE replay on reconnect');
    }
  }

  await subscriber.subscribe(indexChannel, chatChannel);
  logger.info({ collectionId, indexChannel, chatChannel }, 'SSE client subscribed');

  const onMessage = (ch: string, message: string) => {
    if (ch !== indexChannel && ch !== chatChannel) return;

    try {
      const parsed = JSON.parse(message);
      const rawType = parsed.type ?? 'message';
      // Sanitize event type: reject anything that could inject newlines into the
      // SSE frame's event: field. Only allow word chars, colons, dots, hyphens.
      const eventType =
        typeof rawType === 'string' && /^[\w:.-]+$/.test(rawType) ? rawType : 'message';
      // Encode multi-line data: the SSE spec requires each data line to be
      // prefixed with "data: ". A bare \n\n in the payload would prematurely
      // terminate the SSE frame. JSON.stringify output is always single-line,
      // so this is defensive — but correct for any Redis publisher.
      const encodedData = message
        .split('\n')
        .map((line) => `data: ${line}`)
        .join('\n');

      // Assign monotonic ID from shared per-collection counter
      const id = buf.nextId++;
      const sseFrame = `id: ${id}\nevent: ${eventType}\n${encodedData}\n\n`;

      // Store in replay buffer (oldest entry evicted when over the limit)
      appendToBuffer(buf, id, sseFrame);

      reply.raw.write(sseFrame);
    } catch (err) {
      logger.error({ err, message }, 'Failed to parse PubSub message');
    }
  };
  subscriber.on('message', onMessage);

  const heartbeatInterval = setInterval(() => {
    try {
      reply.raw.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeatInterval);
    }
  }, sseConfig.heartbeatIntervalMs);

  request.raw.on('close', () => {
    logger.info({ collectionId }, 'SSE client disconnected');
    clearInterval(heartbeatInterval);
    subscriber.removeListener('message', onMessage);
    // quit() sends QUIT gracefully (flushes pending commands, no reconnect loop)
    // unlike disconnect() which forcefully closes and triggers reconnect attempts.
    subscriber.quit().catch(() => {});
  });
}

export async function registerSSERoutes(
  app: FastifyInstance,
  createSubscriber: () => Redis,
): Promise<void> {
  app.get<{ Querystring: SSEQuerystring }>(
    '/api/sse',
    async (request, reply) => {
      const subscriber = createSubscriber();
      await handleSSE(request, reply, subscriber);
    },
  );
}
