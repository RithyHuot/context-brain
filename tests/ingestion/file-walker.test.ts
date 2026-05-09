import { describe, it, expect, vi } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Mock logger to avoid loadConfig() needing env vars
vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

function makeTempDir(): string {
  const dir = join(tmpdir(), `file-walker-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// Hermetic default: isolate tests from the developer's real global gitignore
// (`core.excludesFile`). Tests that exercise global-gitignore behavior set
// `globalGitignorePath` to an explicit path.
const NO_GLOBAL = { globalGitignorePath: null } as const;

describe.concurrent('FileWalker', () => {
  it('should discover all files recursively', async () => {
    const testDir = makeTempDir();
    try {
      mkdirSync(join(testDir, 'src'), { recursive: true });
      writeFileSync(join(testDir, 'src', 'index.ts'), 'export const a = 1;');
      writeFileSync(join(testDir, 'src', 'utils.ts'), 'export const b = 2;');
      writeFileSync(join(testDir, 'README.md'), '# Hello');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, NO_GLOBAL);

      const relativePaths = files.map((f) => f.relativePath).sort();
      expect(relativePaths).toEqual(['README.md', 'src/index.ts', 'src/utils.ts']);
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should respect .gitignore patterns', async () => {
    const testDir = makeTempDir();
    try {
      mkdirSync(join(testDir, 'src'), { recursive: true });
      mkdirSync(join(testDir, 'tmp-files'), { recursive: true });
      mkdirSync(join(testDir, 'vendor', 'lib'), { recursive: true });

      writeFileSync(join(testDir, 'src', 'index.ts'), 'code');
      writeFileSync(join(testDir, 'tmp-files', 'cache.txt'), 'cached');
      writeFileSync(join(testDir, 'vendor', 'lib', 'dep.js'), 'vendored');
      writeFileSync(join(testDir, '.gitignore'), 'tmp-files/\nvendor/\n');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, NO_GLOBAL);

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toContain('src/index.ts');
      expect(relativePaths).not.toContain('tmp-files/cache.txt');
      expect(relativePaths).not.toContain('vendor/lib/dep.js');
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should honor a global gitignore (core.excludesFile)', async () => {
    const testDir = makeTempDir();
    const globalIgnore = join(testDir, '.global-gitignore');
    try {
      mkdirSync(join(testDir, 'repo', '.worktrees', 'feature-x'), { recursive: true });
      mkdirSync(join(testDir, 'repo', 'src'), { recursive: true });

      writeFileSync(join(testDir, 'repo', 'src', 'keep.ts'), 'code');
      writeFileSync(join(testDir, 'repo', '.worktrees', 'feature-x', 'drop.ts'), 'code');
      writeFileSync(globalIgnore, '.worktrees/\n');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(join(testDir, 'repo'), { globalGitignorePath: globalIgnore });

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toContain('src/keep.ts');
      expect(relativePaths).not.toContain('.worktrees/feature-x/drop.ts');
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('layers per-dir .gitignore on top of the global one', async () => {
    const testDir = makeTempDir();
    const globalIgnore = join(testDir, '.global-gitignore');
    try {
      mkdirSync(join(testDir, 'repo', 'generated'), { recursive: true });
      mkdirSync(join(testDir, 'repo', '.worktrees'), { recursive: true });

      writeFileSync(join(testDir, 'repo', 'src.ts'), 'code');
      writeFileSync(join(testDir, 'repo', 'generated', 'out.ts'), 'code');
      writeFileSync(join(testDir, 'repo', '.worktrees', 'wt.ts'), 'code');
      writeFileSync(join(testDir, 'repo', '.gitignore'), 'generated/\n');
      writeFileSync(globalIgnore, '.worktrees/\n');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(join(testDir, 'repo'), { globalGitignorePath: globalIgnore });

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toContain('src.ts');
      expect(relativePaths).not.toContain('generated/out.ts');
      expect(relativePaths).not.toContain('.worktrees/wt.ts');
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('per-dir .gitignore negation can un-ignore a path matched by the global one', async () => {
    const testDir = makeTempDir();
    const globalIgnore = join(testDir, '.global-gitignore');
    try {
      mkdirSync(join(testDir, 'repo'), { recursive: true });

      writeFileSync(join(testDir, 'repo', 'keep.log'), 'important');
      writeFileSync(join(testDir, 'repo', 'drop.log'), 'noise');
      writeFileSync(join(testDir, 'repo', '.gitignore'), '!keep.log\n');
      writeFileSync(globalIgnore, '*.log\n');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(join(testDir, 'repo'), { globalGitignorePath: globalIgnore });

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toContain('keep.log');
      expect(relativePaths).not.toContain('drop.log');
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('skips global gitignore lookup when globalGitignorePath is null', async () => {
    const testDir = makeTempDir();
    try {
      mkdirSync(join(testDir, '.worktrees'), { recursive: true });
      writeFileSync(join(testDir, 'src.ts'), 'code');
      writeFileSync(join(testDir, '.worktrees', 'wt.ts'), 'code');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, { globalGitignorePath: null });

      const relativePaths = files.map((f) => f.relativePath).sort();
      expect(relativePaths).toEqual(['.worktrees/wt.ts', 'src.ts']);
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should skip binary and image files by extension', async () => {
    const testDir = makeTempDir();
    try {
      writeFileSync(join(testDir, 'app.ts'), 'code');
      writeFileSync(join(testDir, 'image.png'), Buffer.from([0x89, 0x50]));
      writeFileSync(join(testDir, 'binary.wasm'), Buffer.from([0x00, 0x61]));
      writeFileSync(join(testDir, 'archive.zip'), Buffer.from([0x50, 0x4b]));

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, NO_GLOBAL);

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toEqual(['app.ts']);
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should always skip .git directory', async () => {
    const testDir = makeTempDir();
    try {
      mkdirSync(join(testDir, '.git', 'objects'), { recursive: true });
      writeFileSync(join(testDir, '.git', 'config'), '[core]');
      writeFileSync(join(testDir, 'index.ts'), 'code');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, NO_GLOBAL);

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toEqual(['index.ts']);
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should return absolute path and relative path for each file', async () => {
    const testDir = makeTempDir();
    try {
      writeFileSync(join(testDir, 'hello.ts'), 'export const x = 1;');

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, NO_GLOBAL);

      expect(files).toHaveLength(1);
      // realpath resolves symlinks (macOS /var → /private/var), so compare resolved paths
      expect(files[0].absolutePath).toBe(join(realpathSync(testDir), 'hello.ts'));
      expect(files[0].relativePath).toBe('hello.ts');
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('should skip files larger than maxFileSize', async () => {
    const testDir = makeTempDir();
    try {
      writeFileSync(join(testDir, 'small.ts'), 'x');
      writeFileSync(join(testDir, 'large.ts'), 'x'.repeat(2_000_000));

      const { walkFiles } = await import('../../src/ingestion/file-walker.js');
      const files = await walkFiles(testDir, { ...NO_GLOBAL, maxFileSizeBytes: 1_000_000 });

      const relativePaths = files.map((f) => f.relativePath);
      expect(relativePaths).toEqual(['small.ts']);
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });
});
