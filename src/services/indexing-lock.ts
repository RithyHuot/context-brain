import type { Redis } from 'ioredis';
import { workerConfig } from '../config.js';
import { logger } from '../lib/logger.js';

const LOCK_PREFIX = 'index:lock:';
const LOCK_TTL_SECONDS = Math.floor(workerConfig.lockDuration / 1000); // 10 min

export class IndexingLock {
  constructor(private readonly redis: Redis) {}

  private key(collectionId: string): string {
    return `${LOCK_PREFIX}${collectionId}`;
  }

  async acquire(collectionId: string, workerId: string): Promise<boolean> {
    const result = await this.redis.set(
      this.key(collectionId),
      workerId,
      'EX',
      LOCK_TTL_SECONDS,
      'NX',
    );

    if (result === 'OK') {
      logger.info({ collectionId, workerId }, 'Indexing lock acquired');
      return true;
    }

    logger.debug({ collectionId, workerId }, 'Indexing lock already held');
    return false;
  }

  async release(collectionId: string, workerId: string): Promise<void> {
    // Atomic check-then-delete: prevents a race where a second worker acquires
    // the lock between our GET and DEL (standard Redlock release pattern).
    const releaseScript = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `;
    const deleted = await this.redis.eval(releaseScript, 1, this.key(collectionId), workerId);

    if (deleted === 1) {
      logger.info({ collectionId, workerId }, 'Indexing lock released');
    } else {
      logger.warn(
        { collectionId, workerId },
        'Attempted to release lock not owned by this worker',
      );
    }
  }

  async forceRelease(collectionId: string): Promise<void> {
    await this.redis.del(this.key(collectionId));
    logger.info({ collectionId }, 'Indexing lock force-released');
  }

  async extend(collectionId: string, workerId: string): Promise<boolean> {
    // Atomic check-then-extend: prevents extending a lock acquired by a different
    // worker between our GET and EXPIRE calls.
    const extendScript = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("EXPIRE", KEYS[1], ARGV[2])
      else
        return 0
      end
    `;
    const extended = await this.redis.eval(
      extendScript,
      1,
      this.key(collectionId),
      workerId,
      String(LOCK_TTL_SECONDS),
    );

    if (extended === 1) {
      logger.debug({ collectionId, workerId }, 'Indexing lock TTL extended');
      return true;
    }
    return false;
  }

  async isLocked(collectionId: string): Promise<boolean> {
    const owner = await this.redis.get(this.key(collectionId));
    return owner !== null;
  }

  async getOwner(collectionId: string): Promise<string | null> {
    return this.redis.get(this.key(collectionId));
  }
}
