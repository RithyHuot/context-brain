import { eq, and } from 'drizzle-orm';
import { logger } from '../lib/logger.js';
import { getDb } from '../db/index.js';
import { documents } from '../db/schema.js';
import { AppError } from '../lib/errors.js';

export type DocumentStatus =
  | 'unprocessed'
  | 'processing'
  | 'indexed'
  | 'error'
  | 'archived';

const VALID_TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  unprocessed: ['processing'],
  processing: ['indexed', 'error'],
  error: ['processing', 'unprocessed'],
  indexed: ['unprocessed', 'archived'],
  archived: [],
};

export function isValidTransition(
  from: DocumentStatus,
  to: DocumentStatus,
): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface TransitionParams {
  documentId: string;
  from: DocumentStatus;
  to: DocumentStatus;
  errorMessage?: string;
  tokenCount?: number;
}

export async function transitionDocumentStatus(
  params: TransitionParams,
): Promise<void> {
  const { documentId, from, to, errorMessage, tokenCount } = params;

  if (!isValidTransition(from, to)) {
    throw AppError.validation(`Invalid status transition: ${from} -> ${to}`);
  }

  const db = getDb();

  const updates: Record<string, unknown> = {
    status: to,
    updatedAt: new Date(),
  };

  if (to === 'error') {
    updates.errorMessage = errorMessage ?? null;
  } else {
    updates.errorMessage = null;
  }

  if (tokenCount !== undefined) {
    updates.tokenCount = tokenCount;
  }

  logger.debug(
    { documentId, from, to },
    'Transitioning document status',
  );

  const updated = await db
    .update(documents)
    .set(updates)
    .where(and(eq(documents.id, documentId), eq(documents.status, from)))
    .returning({ id: documents.id });

  if (updated.length === 0) {
    throw AppError.validation(
      `Status transition conflict: document ${documentId} was not in expected state '${from}'`,
    );
  }
}
