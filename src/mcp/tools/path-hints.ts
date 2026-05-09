import { readdirSync } from 'node:fs';
import { dirname, extname, basename, relative } from 'node:path';

// Cap how many sibling filenames we cite back to the caller on ENOENT.
// Enough to cover most directories without bloating the tool result.
const MAX_SIBLING_HINTS = 25;

/**
 * On ENOENT, list same-extension siblings in the parent directory so the
 * model has concrete filenames to retry with instead of guessing again.
 *
 * Returns a leading-space-prefixed sentence ready to splice into the error
 * message, or '' when no hint can be made (parent missing/empty/outside the
 * workspace). Defense-in-depth: refuses to readdir above the workspace root
 * even though `validatePath` already covers traversal at the entry point.
 */
export function suggestSiblings(resolvedPath: string, workspaceRoot: string): string {
  const parent = dirname(resolvedPath);
  if (!parent.startsWith(workspaceRoot)) return '';

  let entries: string[];
  try {
    entries = readdirSync(parent);
  } catch {
    return '';
  }

  const ext = extname(resolvedPath).toLowerCase();
  const sameExt = ext
    ? entries.filter((n) => extname(n).toLowerCase() === ext)
    : entries;
  if (sameExt.length === 0) return '';

  const sorted = sameExt.sort();
  const shown = sorted.slice(0, MAX_SIBLING_HINTS);
  const truncated = sorted.length > MAX_SIBLING_HINTS;
  const parentRel = relative(workspaceRoot, parent) || '.';
  const list =
    shown.join(', ') +
    (truncated ? `, … (+${sorted.length - MAX_SIBLING_HINTS} more)` : '');
  return ` Tried name "${basename(resolvedPath)}". Available in ${parentRel}/: ${list}`;
}
