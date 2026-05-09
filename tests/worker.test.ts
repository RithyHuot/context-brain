import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('bullmq', () => {
  const WorkerMock = vi.fn().mockImplementation((name, processor, opts) => ({
    name,
    processor,
    opts,
    on: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
    isRunning: vi.fn().mockReturnValue(true),
  }));

  return {
    Worker: WorkerMock,
    Queue: vi.fn().mockImplementation((name) => ({
      name,
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      getRepeatableJobs: vi.fn().mockResolvedValue([]),
      removeRepeatableByKey: vi.fn(),
    })),
  };
});

vi.mock('ioredis', () => {
  const RedisMock = vi.fn(() => ({
    on: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
    status: 'ready',
    duplicate: vi.fn().mockReturnThis(),
  }));
  return { Redis: RedisMock, default: RedisMock };
});

vi.mock('../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../src/config.js', async () => {
  const actual = await vi.importActual<typeof import('../src/config.js')>('../src/config.js');
  return {
    ...actual,
    loadConfig: vi.fn().mockReturnValue({
      DATABASE_URL: 'postgres://postgres:postgres@localhost:54320/context_brain_test',
      REDIS_URL: 'redis://localhost:56379',
      PORT: 1355,
      LOG_LEVEL: 'info',
      INDEXES_DIR: '/tmp/test-indexes',
      GRAMMARS_DIR: '/tmp/test-grammars',
      WORKSPACE_ROOT: '/workspace',
      EMBEDDING_MODEL: 'nomic-embed-text-v2-moe',
      OLLAMA_URL: 'http://host.docker.internal:11434',
      RERANKER_URL: 'http://127.0.0.1:18080',
    }),
  };
});

describe('createWorkers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should create three workers for each queue', async () => {
    const { Worker } = await import('bullmq');
    const { createWorkers } = await import('../src/worker.js');

    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const mockDb = {} as any;

    const workers = createWorkers(mockRedis, mockDb);

    expect(Worker).toHaveBeenCalledTimes(3);
    expect(workers).toHaveProperty('indexing');
    expect(workers).toHaveProperty('embedding');
    expect(workers).toHaveProperty('maintenance');
  });

  it('should configure indexing worker with correct concurrency', async () => {
    const { Worker } = await import('bullmq');
    const { createWorkers } = await import('../src/worker.js');

    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const mockDb = {} as any;

    createWorkers(mockRedis, mockDb);

    const indexingCall = vi.mocked(Worker).mock.calls.find(
      (call) => call[0] === 'indexing',
    );
    expect(indexingCall).toBeDefined();
    expect((indexingCall![2] as any).concurrency).toBe(2);
  });

  it('should configure document-embedding worker with correct concurrency', async () => {
    const { Worker } = await import('bullmq');
    const { createWorkers } = await import('../src/worker.js');

    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const mockDb = {} as any;

    createWorkers(mockRedis, mockDb);

    const embedCall = vi.mocked(Worker).mock.calls.find(
      (call) => call[0] === 'document-embedding',
    );
    expect(embedCall).toBeDefined();
    expect((embedCall![2] as any).concurrency).toBe(4);
  });

  it('should set correct lockDuration and stalledInterval', async () => {
    const { Worker } = await import('bullmq');
    const { createWorkers } = await import('../src/worker.js');

    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const mockDb = {} as any;

    createWorkers(mockRedis, mockDb);

    const indexingCall = vi.mocked(Worker).mock.calls.find(
      (call) => call[0] === 'indexing',
    );
    const opts = indexingCall![2] as any;
    expect(opts.lockDuration).toBe(600_000);
    expect(opts.stalledInterval).toBe(30_000);
    expect(opts.maxStalledCount).toBe(2);
  });

  it('should provide a closeAll function that shuts down all workers', async () => {
    const { createWorkers } = await import('../src/worker.js');

    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const mockDb = {} as any;

    const workers = createWorkers(mockRedis, mockDb);
    await workers.closeAll();

    expect(workers.indexing.close).toHaveBeenCalled();
    expect(workers.embedding.close).toHaveBeenCalled();
    expect(workers.maintenance.close).toHaveBeenCalled();
  });

  it('should schedule a repeating orphan-sweep on the maintenance queue at startup', async () => {
    const { Queue } = await import('bullmq');
    const { createWorkers } = await import('../src/worker.js');
    const { maintenanceConfig } = await import('../src/config.js');

    const mockRedis = { on: vi.fn(), disconnect: vi.fn(), status: 'ready' } as any;
    const mockDb = {} as any;

    createWorkers(mockRedis, mockDb);

    const maintenanceQueue = vi
      .mocked(Queue)
      .mock.results.map((r) => r.value as any)
      .find((q) => q?.name === 'maintenance');

    expect(maintenanceQueue).toBeDefined();
    expect(maintenanceQueue.add).toHaveBeenCalledTimes(1);

    const addCall = (maintenanceQueue.add as any).mock.calls[0];
    // 3rd arg holds BullMQ job options — must carry a repeat at the configured interval
    expect(addCall[2]).toMatchObject({
      repeat: { every: maintenanceConfig.orphanSweepIntervalMs },
    });
  });
});
