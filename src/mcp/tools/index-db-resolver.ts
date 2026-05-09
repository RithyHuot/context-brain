import { existsSync } from 'node:fs';
import { basename, join, normalize } from 'node:path';

/**
 * Find the standard SQLite index database for a workspace.
 *
 * Two lookup strategies, in order:
 *
 * 1. **Deterministic by collection ID** — when a `collectionId` is known
 *    (external setup with `CB_COLLECTION_ID` or internal gateway routing),
 *    the index lives at `~/.context-brain/indexes/<collectionId>.sqlite`.
 *    This avoids the basename collision that bit us when two collections
 *    happen to share a directory name (common: everyone clones repos into
 *    `~/src/api`).
 *
 * 2. **Basename fallback** — legacy path for repoPath-only setups.
 *    Keeps existing workflows working.
 *
 * A workspace-local `.context-brain/index.sqlite` is also accepted (for
 * self-contained per-repo setups).
 */
export function findIndexDb(workspaceRoot: string, collectionId?: string | null): string | null {
  const homedir = process.env.HOME ?? process.env.USERPROFILE ?? '/tmp';
  const candidates: string[] = [];

  // Preferred: collection-id-keyed location.
  if (collectionId) {
    candidates.push(join(homedir, '.context-brain', 'indexes', `${collectionId}.sqlite`));
  }

  // Per-repo self-contained location (checked before basename fallback so
  // a repo-local index wins over any stale global entry).
  candidates.push(join(workspaceRoot, '.context-brain', 'index.sqlite'));

  // Legacy basename fallback — used when no collectionId is available.
  candidates.push(
    join(homedir, '.context-brain', 'indexes', `${basename(normalize(workspaceRoot)) || 'workspace'}.sqlite`),
  );

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  return null;
}
