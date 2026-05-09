import { AppError } from '../lib/errors.js';

export class DimensionMismatchError extends AppError {
  constructor(
    public readonly collectionDimensions: number,
    public readonly modelDimensions: number,
    public readonly modelName: string,
  ) {
    super(
      500,
      'INTERNAL_ERROR',
      `Embedding dimension mismatch: collection requires ${collectionDimensions}d ` +
        `but fallback model produces ${modelDimensions}d. ` +
        `Restore Ollama or create a new collection with embeddingDimensions=${modelDimensions}.`,
    );
    this.name = 'DimensionMismatchError';
  }
}

export interface DimensionCheckParams {
  collectionDimensions: number;
  modelDimensions: number;
  modelName: string;
}

export function assertDimensionsMatch(params: DimensionCheckParams): void {
  if (params.collectionDimensions !== params.modelDimensions) {
    throw new DimensionMismatchError(
      params.collectionDimensions,
      params.modelDimensions,
      params.modelName,
    );
  }
}
