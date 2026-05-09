import type { RetrievalPipeline } from '../retrieval/retrieval-pipeline.js';
import { AppError } from '../lib/errors.js';

/**
 * Shared retrieval pipeline singleton for route handlers.
 *
 * Both /search and /answer use this module so app bootstrap only needs
 * one setPipeline() call rather than importing both route modules independently.
 *
 * Tests call resetPipeline() in beforeEach to prevent cross-test pollution.
 */

let _pipeline: RetrievalPipeline | null = null;

export function setPipeline(pipeline: RetrievalPipeline): void {
  _pipeline = pipeline;
}

export function getPipeline(): RetrievalPipeline {
  if (!_pipeline) {
    throw AppError.internal(
      'RetrievalPipeline not initialized — call setPipeline() during app bootstrap',
    );
  }
  return _pipeline;
}

export function resetPipeline(): void {
  _pipeline = null;
}
