import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock logger to avoid loadConfig() needing env vars
vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

// Mock bullmq
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation((name, opts) => ({
    name,
    opts,
    add: vi.fn(),
    close: vi.fn(),
    obliterate: vi.fn(),
    getJobCounts: vi.fn().mockResolvedValue({
      active: 0,
      completed: 0,
      failed: 0,
      delayed: 0,
      waiting: 0,
    }),
  })),
  Worker: vi.fn(),
  QueueEvents: vi.fn(),
}));

describe('queue setup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should create three named queues', async () => {
    const { createQueues } = await import('../../src/queues/setup.js');
    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;

    const queues = createQueues(mockRedis);

    expect(queues.indexing.name).toBe('indexing');
    expect(queues.documentEmbedding.name).toBe('document-embedding');
    expect(queues.maintenance.name).toBe('maintenance');
  });

  it('should configure retry and dead-letter behavior for indexing queue', async () => {
    const { Queue } = await import('bullmq');
    const { createQueues } = await import('../../src/queues/setup.js');
    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;

    createQueues(mockRedis);

    const indexingCall = vi.mocked(Queue).mock.calls.find(
      (call) => call[0] === 'indexing',
    );
    expect(indexingCall).toBeDefined();
    const opts = indexingCall![1] as any;
    expect(opts.defaultJobOptions.attempts).toBe(3);
    expect(opts.defaultJobOptions.backoff.type).toBe('exponential');
    expect(opts.defaultJobOptions.backoff.delay).toBe(5000);
    expect(opts.defaultJobOptions.removeOnFail.age).toBe(604800);
  });

  it('should configure retry for document-embedding queue', async () => {
    const { Queue } = await import('bullmq');
    const { createQueues } = await import('../../src/queues/setup.js');
    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;

    createQueues(mockRedis);

    const embedCall = vi.mocked(Queue).mock.calls.find(
      (call) => call[0] === 'document-embedding',
    );
    expect(embedCall).toBeDefined();
    const opts = embedCall![1] as any;
    expect(opts.defaultJobOptions.attempts).toBe(3);
    expect(opts.defaultJobOptions.backoff.delay).toBe(2000);
  });

  it('should provide addDiscoveryJob with deduplication ID', async () => {
    const { createQueues } = await import('../../src/queues/setup.js');
    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const queues = createQueues(mockRedis);

    const collectionId = 'test-collection-id';
    await queues.addDiscoveryJob(collectionId, '/workspace/repo');

    expect(queues.indexing.add).toHaveBeenCalledWith(
      'discover',
      { collectionId, sourcePath: '/workspace/repo' },
      { jobId: `discover-${collectionId}` },
    );
  });

  it('should provide addChunkJob with deduplication ID', async () => {
    const { createQueues } = await import('../../src/queues/setup.js');
    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const queues = createQueues(mockRedis);

    const documentId = 'test-doc-id';
    const collectionId = 'test-collection-id';
    await queues.addChunkJob(documentId, collectionId);

    expect(queues.documentEmbedding.add).toHaveBeenCalledWith(
      'chunk',
      { documentId, collectionId },
      { jobId: `chunk-${documentId}` },
    );
  });
});
