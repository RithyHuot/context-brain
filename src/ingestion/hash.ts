import { createHash } from 'node:crypto';

export function hashFileContent(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}
