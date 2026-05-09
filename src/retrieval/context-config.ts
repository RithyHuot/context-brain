import { AppError } from '../lib/errors.js';

export interface ContextConfig {
  topK: number;
  similarityThreshold: number;
  maxChunksPerFile: number;
  tokenBudget: number;
  mmrEnabled: boolean;
  mmrLambda: number;
  queryExpansionEnabled: boolean;
  rerankerThreshold: number;
  bypassCache: boolean;
  keywords: string[];
  hydeEnabled: boolean;
}

export const DEFAULT_CONTEXT_CONFIG: ContextConfig = {
  topK: 10,
  similarityThreshold: 0.3,
  maxChunksPerFile: 2,
  tokenBudget: 30_000,
  mmrEnabled: true,
  mmrLambda: 0.7,
  queryExpansionEnabled: false,
  rerankerThreshold: 0.0,
  bypassCache: false,
  keywords: [],
  hydeEnabled: false,
};

export function validateContextConfig(partial: Partial<ContextConfig>): void {
  if (partial.topK !== undefined) {
    if (!Number.isInteger(partial.topK) || partial.topK < 1 || partial.topK > 200) {
      throw AppError.validation('topK must be a positive integer no greater than 200');
    }
  }
  if (partial.similarityThreshold !== undefined) {
    if (!Number.isFinite(partial.similarityThreshold) || partial.similarityThreshold < 0 || partial.similarityThreshold > 1) {
      throw AppError.validation('similarityThreshold must be between 0 and 1');
    }
  }
  if (partial.maxChunksPerFile !== undefined) {
    if (!Number.isInteger(partial.maxChunksPerFile) || partial.maxChunksPerFile < 1 || partial.maxChunksPerFile > 50) {
      throw AppError.validation('maxChunksPerFile must be a positive integer no greater than 50');
    }
  }
  if (partial.tokenBudget !== undefined) {
    if (!Number.isInteger(partial.tokenBudget) || partial.tokenBudget < 1 || partial.tokenBudget > 500_000) {
      throw AppError.validation('tokenBudget must be a positive integer no greater than 500,000');
    }
  }
  if (partial.mmrLambda !== undefined) {
    if (!Number.isFinite(partial.mmrLambda) || partial.mmrLambda < 0 || partial.mmrLambda > 1) {
      throw AppError.validation('mmrLambda must be between 0 and 1');
    }
  }
  if (partial.rerankerThreshold !== undefined) {
    if (!Number.isFinite(partial.rerankerThreshold) || partial.rerankerThreshold < 0 || partial.rerankerThreshold > 1) {
      throw AppError.validation('rerankerThreshold must be between 0 and 1');
    }
  }
  if (partial.keywords !== undefined) {
    if (!Array.isArray(partial.keywords) || partial.keywords.length > 50) {
      throw AppError.validation('keywords must have at most 50 items');
    }
    for (const kw of partial.keywords) {
      if (typeof kw !== 'string' || kw.length > 200) {
        throw AppError.validation('each keyword must be a string of 200 characters or fewer');
      }
    }
  }
}

export function mergeContextConfig(
  partial?: Partial<ContextConfig>,
  serverDefaults?: Partial<ContextConfig>,
): ContextConfig {
  const base: ContextConfig = {
    ...DEFAULT_CONTEXT_CONFIG,
    ...serverDefaults,
  };
  if (!partial) return base;
  return { ...base, ...partial };
}
