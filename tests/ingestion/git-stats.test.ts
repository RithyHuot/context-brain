import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFile } from 'node:child_process';

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}));

// Mock config to provide WORKSPACE_ROOT
vi.mock('../../src/config.js', () => ({
  loadConfig: () => ({
    WORKSPACE_ROOT: '/workspace',
  }),
  resetConfig: vi.fn(),
}));

// Mock logger
vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

describe('getCommitCount30d', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return line count from git log output', async () => {
    const { getCommitCount30d } = await import('../../src/ingestion/git-stats.js');

    vi.mocked(execFile).mockImplementation(
      (_cmd: any, _args: any, _opts: any, callback: any) => {
        callback(null, 'abc1234 commit msg\ndef5678 another commit\nghi9012 third\n', '');
        return {} as any;
      },
    );

    const count = await getCommitCount30d('/workspace/repo', 'src/index.ts');
    expect(count).toBe(3);
  });

  it('should return 0 when git is not available', async () => {
    const { getCommitCount30d } = await import('../../src/ingestion/git-stats.js');

    vi.mocked(execFile).mockImplementation(
      (_cmd: any, _args: any, _opts: any, callback: any) => {
        callback(new Error('git not found'), '', '');
        return {} as any;
      },
    );

    const count = await getCommitCount30d('/workspace/repo', 'src/index.ts');
    expect(count).toBe(0);
  });

  it('should return 0 when git log returns empty output', async () => {
    const { getCommitCount30d } = await import('../../src/ingestion/git-stats.js');

    vi.mocked(execFile).mockImplementation(
      (_cmd: any, _args: any, _opts: any, callback: any) => {
        callback(null, '', '');
        return {} as any;
      },
    );

    const count = await getCommitCount30d('/workspace/repo', 'src/index.ts');
    expect(count).toBe(0);
  });
});
