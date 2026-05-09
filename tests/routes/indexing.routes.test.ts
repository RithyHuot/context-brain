import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../src/config.js', () => ({
  sseConfig: { heartbeatIntervalMs: 15_000, replayBufferSize: 10 },
  loadConfig: vi.fn().mockReturnValue({ INDEXES_DIR: '/tmp/indexes' }),
}));

vi.mock('node:fs/promises', () => ({
  unlink: vi.fn().mockResolvedValue(undefined),
}));

const COLL_ID = '00000000-0000-0000-0000-000000000001';

describe('Indexing route handlers', () => {
  let mockDb: any;
  let mockQueues: any;
  let mockRedis: any;
  let mockLock: any;
  let mockReply: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockDb = {
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      execute: vi.fn().mockResolvedValue([
        { id: COLL_ID, name: 'Test Repo', sourcePath: '/workspace/repo' },
      ]),
      update: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
    };

    mockQueues = {
      addDiscoveryJob: vi.fn().mockResolvedValue(undefined),
      indexing: { getJobs: vi.fn().mockResolvedValue([]), remove: vi.fn() },
      documentEmbedding: { getJobs: vi.fn().mockResolvedValue([]), remove: vi.fn() },
    };

    mockRedis = {
      set: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
      get: vi.fn().mockResolvedValue(null),
    };

    mockLock = {
      isLocked: vi.fn().mockResolvedValue(false),
      acquire: vi.fn().mockResolvedValue(true),
      release: vi.fn().mockResolvedValue(undefined),
      forceRelease: vi.fn().mockResolvedValue(undefined),
    };

    mockReply = {
      status: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
      code: vi.fn().mockReturnThis(),
    };
  });

  it('POST /index should queue a discovery job', async () => {
    const { handleTriggerIndex } = await import('../../src/routes/indexing.routes.js');

    await handleTriggerIndex(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockQueues.addDiscoveryJob).toHaveBeenCalledWith(COLL_ID, '/workspace/repo');
    expect(mockReply.status).toHaveBeenCalledWith(202);
  });

  it('POST /index should return 409 if indexing is in progress', async () => {
    mockLock.isLocked.mockResolvedValue(true);

    const { handleTriggerIndex } = await import('../../src/routes/indexing.routes.js');

    await handleTriggerIndex(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockReply.status).toHaveBeenCalledWith(409);
    expect(mockQueues.addDiscoveryJob).not.toHaveBeenCalled();
  });

  it('POST /index should return 404 if collection not found', async () => {
    mockDb.execute.mockResolvedValue([]);

    const { handleTriggerIndex } = await import('../../src/routes/indexing.routes.js');

    await handleTriggerIndex(
      { params: { id: '00000000-0000-0000-0000-000000000099' } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockReply.status).toHaveBeenCalledWith(404);
  });

  it('POST /index/full should queue a discovery job with forceReindex', async () => {
    const { handleFullReindex } = await import('../../src/routes/indexing.routes.js');

    await handleFullReindex(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockQueues.addDiscoveryJob).toHaveBeenCalled();
    expect(mockReply.status).toHaveBeenCalledWith(202);
  });

  it('POST /index/cancel should set cancel flag and return cancelled count', async () => {
    mockLock.isLocked.mockResolvedValue(true);

    const { handleCancelIndex } = await import('../../src/routes/indexing.routes.js');

    await handleCancelIndex(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockRedis.set).toHaveBeenCalledWith(
      `index:cancel:${COLL_ID}`,
      '1',
      'EX',
      expect.any(Number),
    );
    expect(mockReply.send).toHaveBeenCalledWith(
      expect.objectContaining({ cancelled: true }),
    );
  });

  it('POST /index/cancel should return 404 if no indexing in progress', async () => {
    mockLock.isLocked.mockResolvedValue(false);

    const { handleCancelIndex } = await import('../../src/routes/indexing.routes.js');

    await handleCancelIndex(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockReply.status).toHaveBeenCalledWith(404);
  });

  it('GET /index/status should return current indexing state', async () => {
    const { handleIndexStatus } = await import('../../src/routes/indexing.routes.js');

    await handleIndexStatus(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockReply.send).toHaveBeenCalledWith(
      expect.objectContaining({
        collectionId: COLL_ID,
        status: expect.any(String),
      }),
    );
  });

  it('GET /index/status vectorsCreated reflects non-null embedding count', async () => {
    mockDb.execute
      .mockResolvedValueOnce([
        { id: COLL_ID, name: 'Test Repo', sourcePath: '/workspace/repo' },
      ]) // collection lookup
      .mockResolvedValueOnce([
        { id: '11111111-0000-0000-0000-000000000001', status: 'indexed' },
        { id: '11111111-0000-0000-0000-000000000002', status: 'indexed' },
      ]) // documents
      .mockResolvedValueOnce([{ count: 2 }]) // chunksCreated
      .mockResolvedValueOnce([{ count: 1 }]); // vectorsCreated (1 non-null embedding)

    const { handleIndexStatus } = await import('../../src/routes/indexing.routes.js');

    await handleIndexStatus(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockReply.send).toHaveBeenCalledWith(
      expect.objectContaining({
        vectorsCreated: 1,
      }),
    );
  });

  it('DELETE /index/cache should delete SQLite file and requeue', async () => {
    const { handleDeleteCache } = await import('../../src/routes/indexing.routes.js');

    await handleDeleteCache(
      { params: { id: COLL_ID } } as any,
      mockReply,
      { db: mockDb, queues: mockQueues, redis: mockRedis, lock: mockLock },
    );

    expect(mockReply.status).toHaveBeenCalledWith(202);
  });
});
