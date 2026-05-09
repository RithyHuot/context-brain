import { resolve, normalize } from 'node:path';

export class PathValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathValidationError';
  }
}

/**
 * Validate and resolve a file path against the workspace root.
 *
 * Rules:
 * - Reject empty paths
 * - Reject null bytes
 * - Reject ../ traversal that escapes the workspace
 * - Reject absolute paths that are not under the workspace root
 * - Return the fully resolved absolute path
 */
export function validatePath(inputPath: string, workspaceRoot: string): string {
  if (!inputPath || inputPath.trim() === '') {
    throw new PathValidationError('Path must not be empty');
  }

  if (inputPath.includes('\0')) {
    throw new PathValidationError('Path must not contain null bytes');
  }

  // Normalize workspace root (remove trailing slash)
  const normalizedRoot = normalize(workspaceRoot).replace(/\/+$/, '');

  let resolved: string;

  if (inputPath.startsWith('/')) {
    // Absolute path — must be under workspace root
    resolved = normalize(inputPath);
  } else {
    resolved = resolve(normalizedRoot, inputPath);
  }

  // The resolved path must start with the workspace root + /
  // or be exactly the workspace root
  const rootWithSlash = normalizedRoot + '/';
  if (resolved !== normalizedRoot && !resolved.startsWith(rootWithSlash)) {
    if (inputPath.startsWith('/')) {
      throw new PathValidationError(
        `Absolute path "${inputPath}" is not under workspace root "${normalizedRoot}"`,
      );
    }
    throw new PathValidationError(
      `Path traversal detected: "${inputPath}" resolves outside workspace root "${normalizedRoot}"`,
    );
  }

  return resolved;
}
