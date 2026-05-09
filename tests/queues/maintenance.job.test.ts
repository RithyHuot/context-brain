import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('processOrphanSweep', () => {
  let mockDb: any;
  let mockRedis: any;
  let mockLock: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockDb = {
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      execute: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
    };

    mockRedis = {
      scan: vi.fn().mockResolvedValue(['0', []]),
      ttl: vi.fn().mockResolvedValue(500),
      del: vi.fn().mockResolvedValue(1),
    };

    mockLock = {
      forceRelease: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('should query for stuck documents in processing state', async () => {
    const { processOrphanSweep } = await import('../../src/queues/maintenance.job.js');

    await processOrphanSweep({ db: mockDb, redis: mockRedis, lock: mockLock });

    expect(mockDb.select).toHaveBeenCalled();
  });

  it('should reset stuck documents to unprocessed', async () => {
    mockDb.execute.mockResolvedValueOnce([
      { id: 'doc-1', collectionId: 'coll-1', status: 'processing', updatedAt: new Date(Date.now() - 700_000) },
      { id: 'doc-2', collectionId: 'coll-1', status: 'processing', updatedAt: new Date(Date.now() - 700_000) },
    ]);

    const { processOrphanSweep } = await import('../../src/queues/maintenance.job.js');

    await processOrphanSweep({ db: mockDb, redis: mockRedis, lock: mockLock });

    expect(mockDb.update).toHaveBeenCalled();
  });

  it('should clean up stale Redis lock keys', async () => {
    // SCAN returns [cursor, keys]; '0' cursor means scan complete
    mockRedis.scan.mockResolvedValue(['0', ['index:lock:coll-1']]);
    mockRedis.ttl.mockResolvedValue(-1);

    const { processOrphanSweep } = await import('../../src/queues/maintenance.job.js');

    await processOrphanSweep({ db: mockDb, redis: mockRedis, lock: mockLock });

    expect(mockLock.forceRelease).toHaveBeenCalledWith('coll-1');
  });

  it('should not remove locks that have valid TTL', async () => {
    mockRedis.scan.mockResolvedValue(['0', ['index:lock:coll-1']]);
    mockRedis.ttl.mockResolvedValue(300);

    const { processOrphanSweep } = await import('../../src/queues/maintenance.job.js');

    await processOrphanSweep({ db: mockDb, redis: mockRedis, lock: mockLock });

    expect(mockLock.forceRelease).not.toHaveBeenCalled();
  });

  it('should handle errors gracefully without throwing', async () => {
    mockDb.execute.mockRejectedValue(new Error('DB connection lost'));

    const { processOrphanSweep } = await import('../../src/queues/maintenance.job.js');

    await expect(
      processOrphanSweep({ db: mockDb, redis: mockRedis, lock: mockLock }),
    ).resolves.toBeUndefined();
  });
});
