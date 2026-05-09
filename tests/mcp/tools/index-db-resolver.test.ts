import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findIndexDb } from '../../../src/mcp/tools/index-db-resolver.js';

describe('findIndexDb', () => {
  let homeDir: string;
  let originalHome: string | undefined;
  let workspaceA: string;

  beforeEach(() => {
    originalHome = process.env.HOME;
    homeDir = mkdtempSync(join(tmpdir(), 'cb-index-resolver-'));
    process.env.HOME = homeDir;
    mkdirSync(join(homeDir, '.context-brain', 'indexes'), { recursive: true });

    workspaceA = mkdtempSync(join(tmpdir(), 'cb-workspace-api-'));
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(workspaceA, { recursive: true, force: true });
  });

  it('returns null when no index file exists anywhere', () => {
    expect(findIndexDb(workspaceA)).toBeNull();
    expect(findIndexDb(workspaceA, 'collection-123')).toBeNull();
  });

  it('prefers the collection-id-keyed path when collectionId is provided', () => {
    const idPath = join(homeDir, '.context-brain', 'indexes', 'collection-123.sqlite');
    writeFileSync(idPath, '');
    // Also write a basename-collision entry — the collection-id path must win.
    writeFileSync(join(homeDir, '.context-brain', 'indexes', 'api.sqlite'), '');

    const apiBasenameWorkspace = join(workspaceA, '..', 'api');
    mkdirSync(apiBasenameWorkspace, { recursive: true });
    try {
      expect(findIndexDb(apiBasenameWorkspace, 'collection-123')).toBe(idPath);
    } finally {
      rmSync(apiBasenameWorkspace, { recursive: true, force: true });
    }
  });

  it('falls back to basename match when no collectionId is given', () => {
    const basenameIndex = join(homeDir, '.context-brain', 'indexes', `${basename(workspaceA)}.sqlite`);
    writeFileSync(basenameIndex, '');
    expect(findIndexDb(workspaceA)).toBe(basenameIndex);
  });

  it('prefers a per-repo ./.context-brain/index.sqlite if present', () => {
    const repoLocal = join(workspaceA, '.context-brain');
    mkdirSync(repoLocal, { recursive: true });
    const repoIndex = join(repoLocal, 'index.sqlite');
    writeFileSync(repoIndex, '');

    // Basename-match index exists too, but repo-local should come first.
    const basenameIndex = join(homeDir, '.context-brain', 'indexes', `${basename(workspaceA)}.sqlite`);
    writeFileSync(basenameIndex, '');

    expect(findIndexDb(workspaceA)).toBe(repoIndex);
  });

  it('two workspaces sharing a basename get different DBs when collectionId is used', () => {
    const idA = join(homeDir, '.context-brain', 'indexes', 'aaa.sqlite');
    const idB = join(homeDir, '.context-brain', 'indexes', 'bbb.sqlite');
    writeFileSync(idA, '');
    writeFileSync(idB, '');

    // Two "api" directories — the exact collision case we're fixing.
    const workA = mkdtempSync(join(tmpdir(), 'repo-A-api-'));
    const workB = mkdtempSync(join(tmpdir(), 'repo-B-api-'));
    try {
      expect(findIndexDb(workA, 'aaa')).toBe(idA);
      expect(findIndexDb(workB, 'bbb')).toBe(idB);
    } finally {
      rmSync(workA, { recursive: true, force: true });
      rmSync(workB, { recursive: true, force: true });
    }
  });
});

function basename(p: string): string {
  const parts = p.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? 'workspace';
}
