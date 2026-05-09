import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnValue({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  },
}));

const mockWorkerInstance = {
  on: vi.fn(),
  close: vi.fn().mockResolvedValue(undefined),
};

vi.mock('bullmq', () => ({
  Worker: vi.fn().mockImplementation(() => mockWorkerInstance),
}));

vi.mock('../../src/workers/embed-job-processor.js', () => ({
  processEmbedJob: vi.fn(),
}));

vi.mock('../../src/lib/redis.js', () => ({
  createRedisConnection: vi.fn().mockReturnValue({}),
}));

// Static imports — must come after vi.mock() hoisting
import { createEmbedWorker } from '../../src/workers/embed-worker.js';
import { Worker } from 'bullmq';

describe('createEmbedWorker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Re-apply mock after clearAllMocks wipes return values
    vi.mocked(Worker).mockImplementation(() => mockWorkerInstance as unknown as Worker);
    mockWorkerInstance.on.mockReturnValue(mockWorkerInstance);
  });

  it('should create a Worker on the document-embedding queue', () => {
    createEmbedWorker();

    expect(Worker).toHaveBeenCalledWith(
      'document-embedding',
      expect.any(Function),
      expect.objectContaining({
        concurrency: 4,
        lockDuration: 600_000,
        stalledInterval: 30_000,
        maxStalledCount: 2,
        removeOnComplete: expect.any(Object),
        removeOnFail: expect.objectContaining({ age: 604800 }),
      }),
    );
  });

  it('should register error and failed event handlers', () => {
    createEmbedWorker({ concurrency: 2 });

    expect(mockWorkerInstance.on).toHaveBeenCalledWith('failed', expect.any(Function));
    expect(mockWorkerInstance.on).toHaveBeenCalledWith('error', expect.any(Function));
  });
});
