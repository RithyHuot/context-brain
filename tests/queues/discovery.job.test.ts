import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../../src/ingestion/file-walker.js', () => ({
  walkFiles: vi.fn().mockResolvedValue([
    { absolutePath: '/workspace/repo/src/index.ts', relativePath: 'src/index.ts' },
    { absolutePath: '/workspace/repo/README.md', relativePath: 'README.md' },
  ]),
}));

vi.mock('../../src/ingestion/hash.js', () => ({
  hashFileContent: vi.fn().mockReturnValue('abc123def456'),
}));

vi.mock('../../src/ingestion/git-stats.js', () => ({
  getCommitCount30d: vi.fn().mockResolvedValue(3),
}));

vi.mock('../../src/ingestion/mime-detect.js', () => ({
  detectMimeType: vi.fn().mockReturnValue('text/x-typescript'),
  detectDocumentType: vi.fn().mockReturnValue('code'),
}));

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn().mockResolvedValue('export const x = 1;'),
  stat: vi.fn().mockResolvedValue({
    mtimeMs: Date.now(),
    mtime: new Date(),
  }),
}));

vi.mock('../../src/ingestion/import-graph.js', () => ({
  extractImports: vi.fn().mockReturnValue([]),
}));

describe('processDiscoveryJob', () => {
  let mockDb: any;
  let mockQueues: any;
  let mockRedis: any;
  let mockLock: any;
  let mockSqliteIndex: {
    deleteImportsForFile: ReturnType<typeof vi.fn>;
    insertImportEdge: ReturnType<typeof vi.fn>;
  };
  let mockGetSqliteIndex: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockDb = {
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([{ id: 'new-doc-id', name: 'src/index.ts' }]),
      update: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
      execute: vi.fn().mockResolvedValue([]),
    };

    mockQueues = {
      addChunkJob: vi.fn().mockResolvedValue(undefined),
    };

    mockRedis = {
      publish: vi.fn().mockResolvedValue(1),
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(1),
    };

    mockLock = {
      acquire: vi.fn().mockResolvedValue(true),
      release: vi.fn().mockResolvedValue(undefined),
    };

    mockSqliteIndex = {
      deleteImportsForFile: vi.fn(),
      insertImportEdge: vi.fn(),
    };
    mockGetSqliteIndex = vi.fn().mockReturnValue(mockSqliteIndex);
  });

  const baseDeps = () => ({
    db: mockDb,
    queues: mockQueues,
    redis: mockRedis,
    lock: mockLock,
    getSqliteIndex: mockGetSqliteIndex,
  });

  it('should walk files in the source path', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');
    const { walkFiles } = await import('../../src/ingestion/file-walker.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(walkFiles).toHaveBeenCalledWith('/workspace/repo', undefined);
  });

  it('should compute SHA-256 hash for each file', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');
    const { hashFileContent } = await import('../../src/ingestion/hash.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(hashFileContent).toHaveBeenCalledTimes(2);
  });

  it('should publish index:started event via Redis', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockRedis.publish).toHaveBeenCalledWith(
      'index:progress:coll-1',
      expect.stringContaining('"type":"index:started"'),
    );
  });

  it('should queue chunk jobs for each new/changed file', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockQueues.addChunkJob).toHaveBeenCalledTimes(2);
  });

  it('should acquire indexing lock before processing', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockLock.acquire).toHaveBeenCalledWith('coll-1', expect.any(String));
  });

  it('should skip processing if lock cannot be acquired', async () => {
    mockLock.acquire.mockResolvedValue(false);

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');
    const { walkFiles } = await import('../../src/ingestion/file-walker.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(walkFiles).not.toHaveBeenCalled();
  });

  it('should check cancellation flag via Redis', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockRedis.get).toHaveBeenCalledWith('index:cancel:coll-1');
  });

  it('should publish index:completed on success', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockRedis.publish).toHaveBeenCalledWith(
      'index:progress:coll-1',
      expect.stringContaining('"type":"index:completed"'),
    );
  });

  it('should update collection lastSyncedAt on successful completion', async () => {
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');
    const { collections } = await import('../../src/db/schema.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    const collectionUpdate = mockDb.update.mock.calls.find(
      (args: unknown[]) => args[0] === collections,
    );
    expect(collectionUpdate).toBeDefined();

    const setWithSyncedAt = mockDb.set.mock.calls.find(
      (args: Array<Record<string, unknown>>) => 'lastSyncedAt' in args[0],
    );
    expect(setWithSyncedAt).toBeDefined();
    expect(setWithSyncedAt![0].lastSyncedAt).toBeInstanceOf(Date);
  });

  it('should not update lastSyncedAt when discovery is cancelled', async () => {
    mockRedis.get.mockResolvedValue('1');

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    const setWithSyncedAt = mockDb.set.mock.calls.find(
      (args: Array<Record<string, unknown>>) => 'lastSyncedAt' in args[0],
    );
    expect(setWithSyncedAt).toBeUndefined();
  });

  it('should not update lastSyncedAt when discovery throws', async () => {
    const { walkFiles } = await import('../../src/ingestion/file-walker.js');
    vi.mocked(walkFiles).mockRejectedValueOnce(new Error('boom'));

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await expect(
      processDiscoveryJob(
        { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
        baseDeps(),
      ),
    ).rejects.toThrow('boom');

    const setWithSyncedAt = mockDb.set.mock.calls.find(
      (args: Array<Record<string, unknown>>) => 'lastSyncedAt' in args[0],
    );
    expect(setWithSyncedAt).toBeUndefined();
  });

  it('should extract imports and write edges for code files in supported languages', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');
    vi.mocked(extractImports).mockReturnValueOnce([
      { sourceFile: 'src/index.ts', targetFile: 'react', importNames: ['useState'] },
      { sourceFile: 'src/index.ts', targetFile: './foo', importNames: ['foo'] },
    ]);

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockGetSqliteIndex).toHaveBeenCalledWith('coll-1');
    expect(mockSqliteIndex.insertImportEdge).toHaveBeenCalledWith(
      'src/index.ts',
      'react',
      ['useState'],
    );
    expect(mockSqliteIndex.insertImportEdge).toHaveBeenCalledWith(
      'src/index.ts',
      './foo',
      ['foo'],
    );
  });

  it('should skip import extraction for non-importable files (markdown)', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    // extractImports must not see README.md — we filter before calling it
    const readmeCalls = vi
      .mocked(extractImports)
      .mock.calls.filter((args) => args[1] === 'README.md');
    expect(readmeCalls).toHaveLength(0);

    const deleteForReadme = mockSqliteIndex.deleteImportsForFile.mock.calls.filter(
      (args: unknown[]) => args[0] === 'README.md',
    );
    expect(deleteForReadme).toHaveLength(0);
  });

  it('should delete existing edges before inserting new ones (handles content updates)', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');
    vi.mocked(extractImports).mockReturnValueOnce([
      { sourceFile: 'src/index.ts', targetFile: 'react', importNames: ['useState'] },
    ]);

    const order: string[] = [];
    mockSqliteIndex.deleteImportsForFile.mockImplementation((file: string) => {
      order.push(`delete:${file}`);
    });
    mockSqliteIndex.insertImportEdge.mockImplementation((source: string) => {
      order.push(`insert:${source}`);
    });

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockSqliteIndex.deleteImportsForFile).toHaveBeenCalledWith('src/index.ts');
    // delete for a file must precede any insert for that file
    const deleteIdx = order.indexOf('delete:src/index.ts');
    const firstInsertIdx = order.indexOf('insert:src/index.ts');
    expect(deleteIdx).toBeGreaterThanOrEqual(0);
    expect(firstInsertIdx).toBeGreaterThan(deleteIdx);
  });

  it('should not abort the job when extractImports throws for one file', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');
    vi.mocked(extractImports).mockImplementationOnce(() => {
      throw new Error('parser exploded');
    });

    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    expect(mockRedis.publish).toHaveBeenCalledWith(
      'index:progress:coll-1',
      expect.stringContaining('"type":"index:completed"'),
    );
  });

  it('should not re-extract imports for unchanged files', async () => {
    // Simulate existing doc with same hash — the job should `continue` past it.
    mockDb.execute.mockResolvedValueOnce([
      { id: 'existing-doc-id', contentHash: 'abc123def456' },
    ]);

    const { extractImports } = await import('../../src/ingestion/import-graph.js');
    const { processDiscoveryJob } = await import('../../src/queues/discovery.job.js');

    await processDiscoveryJob(
      { collectionId: 'coll-1', sourcePath: '/workspace/repo' },
      baseDeps(),
    );

    // First file (src/index.ts) was unchanged — extractImports must not be called on it.
    const indexCalls = vi
      .mocked(extractImports)
      .mock.calls.filter((args) => args[1] === 'src/index.ts');
    expect(indexCalls).toHaveLength(0);
  });
});
