import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceInfo } from '../../../src/mcp/tools/workspace-info.js';

describe('workspace_info', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-test-'));
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('should detect TypeScript project from package.json', async () => {
    writeFileSync(
      join(tempDir, 'package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }),
    );
    writeFileSync(join(tempDir, 'tsconfig.json'), '{}');

    const result = await workspaceInfo(tempDir);
    expect(result.repoPath).toBe(tempDir);
    expect(result.language).toBe('typescript');
    expect(result.manifest.name).toBe('test-project');
    expect(result.manifest.version).toBe('1.0.0');
  });

  it('should detect Python project from pyproject.toml', async () => {
    const pyDir = join(tempDir, 'py-project');
    mkdirSync(pyDir, { recursive: true });
    writeFileSync(join(pyDir, 'pyproject.toml'), '[tool.poetry]\nname = "mypy"\n');

    const result = await workspaceInfo(pyDir);
    expect(result.language).toBe('python');
  });

  it('should detect Go project from go.mod', async () => {
    const goDir = join(tempDir, 'go-project');
    mkdirSync(goDir, { recursive: true });
    writeFileSync(join(goDir, 'go.mod'), 'module example.com/mymod\n\ngo 1.21\n');

    const result = await workspaceInfo(goDir);
    expect(result.language).toBe('go');
  });

  it('should detect Rust project from Cargo.toml', async () => {
    const rustDir = join(tempDir, 'rust-project');
    mkdirSync(rustDir, { recursive: true });
    writeFileSync(join(rustDir, 'Cargo.toml'), '[package]\nname = "myrust"\n');

    const result = await workspaceInfo(rustDir);
    expect(result.language).toBe('rust');
  });

  it('should return unknown for unrecognized project', async () => {
    const emptyDir = join(tempDir, 'empty-project');
    mkdirSync(emptyDir, { recursive: true });

    const result = await workspaceInfo(emptyDir);
    expect(result.language).toBe('unknown');
    expect(result.manifest.name).toBe('empty-project');
  });
});
