import { readdirSync, readFileSync, statSync, lstatSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import type { SymbolLocation } from '../types.js';
import { AppError } from '../../lib/errors.js';

const MAX_DEPTH = 10;
const MAX_RESULTS = 1000;

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.git',
  '.svn',
  '.hg',
  '__pycache__',
  '.tox',
  '.mypy_cache',
  'target', // Rust
  'vendor', // Go
]);

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.pyi',
  '.go',
  '.rs',
  '.java',
  '.c', '.h', '.cpp', '.hpp', '.cc', '.cxx',
  '.cs',
  '.rb',
  '.php',
  '.swift',
  '.kt', '.kts',
  '.scala',
  '.vue', '.svelte',
]);

/**
 * Text-based symbol search across workspace.
 * Walks directories recursively (max depth 10), skips hidden dirs, node_modules, dist.
 * Matches word-boundary regex in code-extension files.
 */
export async function findSymbol(
  workspaceRoot: string,
  symbolName: string,
): Promise<SymbolLocation[]> {
  // Reject misuse loudly. The previous behavior was to return [] on a missing
  // or empty symbolName, which the model could not distinguish from "no
  // matches" — so a typo'd argument key (e.g. `name` instead of `symbolName`)
  // would silently steer the model into hallucinating filenames downstream.
  if (typeof symbolName !== 'string' || symbolName.trim() === '') {
    throw AppError.validation(
      'find_symbol: required arg "symbolName" must be a non-empty string. ' +
        'Pass the exact identifier you want to locate, e.g. {"symbolName":"ProductRank"}.',
    );
  }

  // Sanitize symbolName for regex — escape special chars
  const escaped = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\b${escaped}\\b`, 'g');

  const results: SymbolLocation[] = [];

  walkDirectory(workspaceRoot, workspaceRoot, 0, regex, results, MAX_RESULTS);

  return results;
}

function walkDirectory(
  root: string,
  dir: string,
  depth: number,
  regex: RegExp,
  results: SymbolLocation[],
  maxResults: number,
): void {
  if (depth > MAX_DEPTH) return;
  if (results.length >= maxResults) return;

  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    // Skip hidden dirs/files (starting with .)
    if (entry.startsWith('.')) continue;

    // Skip known non-code directories
    if (SKIP_DIRS.has(entry)) continue;

    const fullPath = join(dir, entry);

    // Skip symlinks
    try {
      if (lstatSync(fullPath).isSymbolicLink()) continue;
    } catch {
      continue;
    }

    let stat;
    try {
      stat = statSync(fullPath);
    } catch {
      continue;
    }

    if (stat.isDirectory()) {
      walkDirectory(root, fullPath, depth + 1, regex, results, maxResults);
      if (results.length >= maxResults) return;
    } else if (stat.isFile()) {
      const ext = extname(entry).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) continue;

      searchFile(root, fullPath, regex, results);
    }
  }
}

function searchFile(
  root: string,
  filePath: string,
  regex: RegExp,
  results: SymbolLocation[],
): void {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf-8');
  } catch {
    return;
  }

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(lines[i])) !== null) {
      results.push({
        path: relative(root, filePath),
        line: i + 1, // 1-indexed
        column: match.index,
      });
    }
  }
}
