import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

describe('IndexingLock', () => {
  let mockRedis: any;

  beforeEach(() => {
    mockRedis = {
      set: vi.fn(),
      get: vi.fn(),
      del: vi.fn(),
      expire: vi.fn(),
      publish: vi.fn(),
      eval: vi.fn(),
    };
    vi.clearAllMocks();
  });

  it('should acquire lock when not held', async () => {
    mockRedis.set.mockResolvedValue('OK');

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    const acquired = await lock.acquire('collection-1', 'worker-1');
    expect(acquired).toBe(true);

    expect(mockRedis.set).toHaveBeenCalledWith(
      'index:lock:collection-1',
      'worker-1',
      'EX',
      600,
      'NX',
    );
  });

  it('should fail to acquire when lock is already held', async () => {
    mockRedis.set.mockResolvedValue(null);

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    const acquired = await lock.acquire('collection-1', 'worker-2');
    expect(acquired).toBe(false);
  });

  it('should release lock only if owned by the caller', async () => {
    // Lua script returns 1 when owner matches and key is deleted
    mockRedis.eval.mockResolvedValue(1);

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    await lock.release('collection-1', 'worker-1');
    expect(mockRedis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      'index:lock:collection-1',
      'worker-1',
    );
  });

  it('should not release lock owned by another worker', async () => {
    // Lua script returns 0 when owner does not match
    mockRedis.eval.mockResolvedValue(0);

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    await lock.release('collection-1', 'worker-1');
    // del is never called directly — the Lua script handles the deletion atomically
    expect(mockRedis.del).not.toHaveBeenCalled();
  });

  it('should extend lock TTL', async () => {
    // Lua script returns 1 when owner matches and TTL is extended
    mockRedis.eval.mockResolvedValue(1);

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    const extended = await lock.extend('collection-1', 'worker-1');
    expect(extended).toBe(true);
    expect(mockRedis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      'index:lock:collection-1',
      'worker-1',
      '600',
    );
  });

  it('should not extend lock owned by another worker', async () => {
    // Lua script returns 0 when owner does not match
    mockRedis.eval.mockResolvedValue(0);

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    const extended = await lock.extend('collection-1', 'worker-1');
    expect(extended).toBe(false);
  });

  it('should check if lock is held', async () => {
    mockRedis.get.mockResolvedValue('worker-1');

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    const held = await lock.isLocked('collection-1');
    expect(held).toBe(true);
  });

  it('should report lock not held when key is missing', async () => {
    mockRedis.get.mockResolvedValue(null);

    const { IndexingLock } = await import('../../src/services/indexing-lock.js');
    const lock = new IndexingLock(mockRedis);

    const held = await lock.isLocked('collection-1');
    expect(held).toBe(false);
  });
});
