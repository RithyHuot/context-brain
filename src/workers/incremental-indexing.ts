import { logger } from '../lib/logger.js';

export interface DocumentForSkipCheck {
  status: string;
  contentHash: string | null;
}

export function shouldSkipDocument(document: DocumentForSkipCheck): boolean {
  if (document.status === 'indexed') {
    logger.debug('Document already indexed, skipping embedding');
    return true;
  }

  return false;
}
