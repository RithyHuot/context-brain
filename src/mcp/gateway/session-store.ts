import { randomUUID } from 'node:crypto';
import type { PoolHandle, McpPool } from '../pool/mcp-pool.js';
import { logger } from '../../lib/logger.js';

/**
 * Pin one MCP session to one pool slot for the session's lifetime.
 *
 * A session is created when a client sends `initialize` on a new collection.
 * The gateway acquires a pool slot bound to that collection's workspace and
 * records `{sessionId → {slotHandle, collectionId, sourcePath, idleTimer}}`.
 * Every subsequent request on that session ID routes to the same slot.
 *
 * Why pin: tools inside a turn rely on consistent worker state — the grammar
 * loader cache, in-flight SQLite handles, etc. Routing round-robin across
 * slots would re-init the worker on every call.
 *
 * Why per-collection: we never allow a session ID bound to collection A to
 * handle a request on collection B's URL. That invariant is the fence against
 * cross-collection pollution; it's enforced in `getAndTouch()`.
 *
 * Session end conditions:
 *   - idle timeout (default 5 min) — releases the slot.
 *   - explicit `close(sessionId)` from the gateway route on MCP shutdown.
 *   - pool-wide `closeAll()` at server shutdown.
 */

export interface SessionRecord {
  sessionId: string;
  collectionId: string;
  sourcePath: string;
  slotHandle: PoolHandle;
  idleTimer: ReturnType<typeof setTimeout>;
}

export interface SessionStoreOptions {
  pool: McpPool;
  idleMs: number;
}

export class SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly options: SessionStoreOptions;

  constructor(options: SessionStoreOptions) {
    this.options = options;
  }

  /**
   * Create a new session pinned to the given collection's slot.
   */
  async create(collectionId: string, sourcePath: string): Promise<SessionRecord> {
    const slotHandle = await this.options.pool.acquire(sourcePath);
    const sessionId = randomUUID();
    const record: SessionRecord = {
      sessionId,
      collectionId,
      sourcePath,
      slotHandle,
      idleTimer: this.armIdleTimer(sessionId),
    };
    this.sessions.set(sessionId, record);
    logger.debug(
      { sessionId, collectionId, sourcePath, slotIndex: slotHandle.slotIndex },
      'mcp-gateway session opened',
    );
    return record;
  }

  /**
   * Look up a session and verify it was opened against the expected collection.
   * Refreshes the idle timer on hit — requests on a session extend its life.
   *
   * Returns null if the session doesn't exist OR is bound to a different
   * collection (treated identically to "not found" so the caller returns 401
   * rather than leaking whether the session ID is known).
   */
  getAndTouch(sessionId: string, expectedCollectionId: string): SessionRecord | null {
    const record = this.sessions.get(sessionId);
    if (!record) return null;
    if (record.collectionId !== expectedCollectionId) return null;

    clearTimeout(record.idleTimer);
    record.idleTimer = this.armIdleTimer(sessionId);
    return record;
  }

  /**
   * Close a session: cancel the idle timer and release its pool slot.
   * Idempotent — closing an already-closed session is a no-op.
   */
  async close(sessionId: string): Promise<void> {
    const record = this.sessions.get(sessionId);
    if (!record) return;

    clearTimeout(record.idleTimer);
    this.sessions.delete(sessionId);
    try {
      await this.options.pool.release(record.slotHandle);
    } catch (err) {
      logger.warn(
        { sessionId, collectionId: record.collectionId, err },
        'mcp-gateway failed to release slot — session removed anyway',
      );
    }
    logger.debug(
      { sessionId, collectionId: record.collectionId },
      'mcp-gateway session closed',
    );
  }

  /**
   * Close all open sessions. Called on server shutdown.
   */
  async closeAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.close(id)));
  }

  /** Number of currently open sessions — for health reporting and tests. */
  get size(): number {
    return this.sessions.size;
  }

  private armIdleTimer(sessionId: string): ReturnType<typeof setTimeout> {
    // Unref so an idle gateway doesn't keep the Node process alive
    // during shutdown in tests.
    const t = setTimeout(() => {
      logger.info({ sessionId }, 'mcp-gateway session idle timeout — releasing slot');
      void this.close(sessionId);
    }, this.options.idleMs);
    t.unref?.();
    return t;
  }
}
