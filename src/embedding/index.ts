export { OllamaClient } from './ollama-client.js';
export type {
  OllamaClientOptions,
  EmbedRequest,
  EmbedResponse,
  GenerateRequest,
  GenerateResponse,
  OllamaTagsResponse,
} from './ollama-client.js';
export {
  OllamaError,
  OllamaConnectionError,
  OllamaModelNotFoundError,
  OllamaTimeoutError,
} from './ollama-client.js';

export { FallbackEmbedder } from './fallback-embedder.js';

export { EmbeddingProvider } from './embedding-provider.js';
export type { EmbeddingProviderOptions, EmbedResult } from './embedding-provider.js';

export { assertDimensionsMatch, DimensionMismatchError } from './dimension-guard.js';
export type { DimensionCheckParams } from './dimension-guard.js';
