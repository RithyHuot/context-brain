import { readdir, stat, readFile, realpath } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import ignore, { type Ignore } from 'ignore';
import { logger } from '../lib/logger.js';

export interface WalkedFile {
  absolutePath: string;
  relativePath: string;
}

export interface WalkOptions {
  maxFileSizeBytes?: number;
  /**
   * Path to a global gitignore file applied at the walk root. When `undefined`,
   * resolved from `git config --global core.excludesFile` or the XDG default
   * (`$XDG_CONFIG_HOME/git/ignore`). Pass `null` to disable global-gitignore lookup.
   */
  globalGitignorePath?: string | null;
}

/** Extensions that are always skipped (binary/media files). */
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.svg', '.webp', '.avif',
  '.mp3', '.mp4', '.wav', '.ogg', '.flac', '.avi', '.mov', '.mkv', '.webm',
  '.zip', '.tar', '.gz', '.bz2', '.xz', '.7z', '.rar',
  '.wasm', '.bin', '.exe', '.dll', '.so', '.dylib', '.o', '.a',
  '.pdf',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.db', '.sqlite', '.sqlite3',
  '.lock',
]);

/** Filenames that are always skipped. */
const SKIP_FILENAMES = new Set([
  '.DS_Store',
]);

/** Directories that are always skipped regardless of .gitignore. */
const ALWAYS_SKIP_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.parcel-cache',
  'coverage',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  'target',
  'build',
  'dist',
  'out',
]);

/** Read a text file and return its content, or null if missing / unreadable. */
async function readGitignoreContent(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf-8');
  } catch {
    return null;
  }
}

/**
 * Build a single `ignore` matcher by applying all gitignore contents in order.
 * Later contents override earlier ones (matching git's precedence — a `!foo`
 * in a per-dir .gitignore can un-ignore a path matched by the global one).
 */
function buildMatcher(contents: readonly string[]): Ignore {
  const matcher = ignore();
  for (const content of contents) matcher.add(content);
  return matcher;
}

/**
 * Resolve the path to the user's global gitignore the way git itself does:
 * honor `core.excludesFile` if set, otherwise fall back to
 * `$XDG_CONFIG_HOME/git/ignore` (or `~/.config/git/ignore` when XDG is unset).
 * Always returns a path — `readGitignoreContent` handles the case where the
 * file doesn't exist.
 */
function resolveGlobalGitignorePath(): string {
  // spawnSync returns { status: null, error } when git isn't on PATH — no throw
  // to catch, so the status===0 guard handles both "unset" and "git missing".
  const result = spawnSync('git', ['config', '--global', '--get', '--path', 'core.excludesFile'], {
    encoding: 'utf-8',
  });
  if (result.status === 0) {
    const path = result.stdout.trim();
    if (path) return path;
  }
  const xdg = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  return join(xdg, 'git', 'ignore');
}

/**
 * Walk a directory tree, returning all indexable text files.
 *
 * Gitignore handling:
 * - Reads .gitignore at every directory level (not just the root).
 * - Uses the `ignore` package for full git-compatible pattern matching:
 *   double-star globs, leading-slash anchoring, negation (!), etc.
 * - Each directory's .gitignore applies to that directory and its descendants,
 *   matching git's own scoping rules.
 *
 * Also skips binary files, symlinks, oversized files, and the directories in
 * ALWAYS_SKIP_DIRS (node_modules, .git, dist, etc.).
 */
export async function walkFiles(
  rootDir: string,
  options: WalkOptions = {},
): Promise<WalkedFile[]> {
  const { maxFileSizeBytes = 10_000_000 } = options; // 10 MB
  const resolvedRoot = await realpath(rootDir);
  const results: WalkedFile[] = [];

  // Resolve and load the global gitignore once, at the root, before descending.
  // `null` explicitly disables lookup; `undefined` (the default) resolves via git.
  const globalPath =
    options.globalGitignorePath === null
      ? null
      : options.globalGitignorePath ?? resolveGlobalGitignorePath();
  const globalContent = globalPath ? await readGitignoreContent(globalPath) : null;
  const rootContents: string[] = globalContent !== null ? [globalContent] : [];
  const rootMatcher = buildMatcher(rootContents);

  // Walk carries the cumulative list of gitignore contents (root → current dir)
  // and a matcher built from that list. When a directory has its own
  // `.gitignore`, we rebuild the matcher with the new content appended so later
  // `!` negations can correctly override earlier ignore rules (git semantics).
  // The matcher is reused across siblings that have no local `.gitignore`.
  async function walk(
    dir: string,
    parentContents: readonly string[],
    parentMatcher: Ignore,
  ): Promise<void> {
    const localContent = await readGitignoreContent(join(dir, '.gitignore'));
    const contents = localContent !== null ? [...parentContents, localContent] : parentContents;
    const matcher = localContent !== null ? buildMatcher(contents) : parentMatcher;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      logger.warn({ err, dir }, 'Cannot read directory — skipping');
      return;
    }

    for (const entry of entries) {
      // Skip symlinks entirely to prevent directory traversal attacks
      if (entry.isSymbolicLink()) continue;

      const fullPath = join(dir, entry.name);

      // Containment check: ensure path stays within rootDir
      let resolved: string;
      try {
        resolved = await realpath(fullPath);
      } catch {
        continue;
      }
      if (!resolved.startsWith(resolvedRoot + '/') && resolved !== resolvedRoot) {
        logger.debug({ path: fullPath, resolvedRoot }, 'Skipping path outside rootDir');
        continue;
      }

      const relPath = relative(resolvedRoot, resolved);
      const ignored = matcher.ignores(relPath);

      if (entry.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(entry.name)) continue;
        if (ignored) continue;
        await walk(resolved, contents, matcher);
      } else if (entry.isFile()) {
        if (SKIP_FILENAMES.has(entry.name)) continue;
        const ext = extname(entry.name).toLowerCase();
        if (BINARY_EXTENSIONS.has(ext)) continue;
        if (ignored) continue;

        try {
          const fileStat = await stat(fullPath);
          if (fileStat.size > maxFileSizeBytes) {
            logger.debug({ path: relPath, size: fileStat.size }, 'Skipping oversized file');
            continue;
          }
        } catch {
          continue;
        }

        results.push({
          absolutePath: resolved,
          relativePath: relPath,
        });
      }
    }
  }

  await walk(resolvedRoot, rootContents, rootMatcher);
  return results;
}
