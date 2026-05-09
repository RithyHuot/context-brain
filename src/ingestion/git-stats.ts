import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { loadConfig } from '../config.js';
import { logger } from '../lib/logger.js';

/**
 * Returns the number of commits that touched `filepath` in the last 30 days.
 * Returns 0 if git is unavailable or the directory is not a git repo.
 *
 * Validates that repoPath stays within the configured WORKSPACE_ROOT
 * to prevent arbitrary directory access.
 */
export async function getCommitCount30d(
  repoPath: string,
  filepath: string,
): Promise<number> {
  const config = loadConfig();
  const resolvedRoot = resolve(config.WORKSPACE_ROOT);
  const resolvedRepo = resolve(repoPath);

  if (!resolvedRepo.startsWith(resolvedRoot + '/') && resolvedRepo !== resolvedRoot) {
    logger.warn({ repoPath, workspaceRoot: config.WORKSPACE_ROOT }, 'repoPath escapes WORKSPACE_ROOT — rejecting');
    return 0;
  }

  // Reject null bytes in filepath
  if (filepath.includes('\0')) {
    logger.warn({ filepath }, 'filepath contains null byte — rejecting');
    return 0;
  }

  return new Promise((resolve) => {
    execFile(
      'git',
      ['log', '--since=30 days ago', '--oneline', '--', filepath],
      { cwd: resolvedRepo, timeout: 10_000 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          if (err) {
            logger.debug({ repoPath, filepath }, 'git log failed — defaulting commit count to 0');
          }
          resolve(0);
          return;
        }
        resolve(stdout.trim().split('\n').length);
      },
    );
  });
}