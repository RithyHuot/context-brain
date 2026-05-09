import { logger } from '../lib/logger.js';
import {
  OllamaClient,
  OllamaConnectionError,
  OllamaTimeoutError,
  type OllamaClientOptions,
} from './ollama-client.js';
import { FallbackEmbedder } from './fallback-embedder.js';
import { assertDimensionsMatch } from './dimension-guard.js';

export interface EmbeddingProviderOptions {
  ollamaBaseUrl: string;
  model: string;
  dimensions: number;
  embedTimeoutMs?: number;
}

export interface EmbedResult {
  embeddings: number[][];
  provider: 'ollama' | 'fallback';
  dimensions: number;
  model: string;
}

export class EmbeddingProvider {
  private readonly ollama: OllamaClient;
  private readonly fallback: FallbackEmbedder;
  private readonly model: string;
  private readonly collectionDimensions: number;

  constructor(options: EmbeddingProviderOptions) {
    this.ollama = new OllamaClient({
      baseUrl: options.ollamaBaseUrl,
      embedTimeoutMs: options.embedTimeoutMs,
    });
    this.fallback = new FallbackEmbedder();
    this.model = options.model;
    this.collectionDimensions = options.dimensions;
  }

  async embed(texts: string[]): Promise<EmbedResult> {
    try {
      const response = await this.ollama.embed({
        model: this.model,
        input: texts,
      });

      return {
        embeddings: response.embeddings,
        provider: 'ollama',
        dimensions: response.embeddings[0]?.length ?? this.collectionDimensions,
        model: this.model,
      };
    } catch (error) {
      if (
        !(error instanceof OllamaConnectionError) &&
        !(error instanceof OllamaTimeoutError)
      ) {
        throw error;
      }

      logger.warn(
        { err: error },
        'Ollama unavailable, attempting in-process fallback',
      );

      assertDimensionsMatch({
        collectionDimensions: this.collectionDimensions,
        modelDimensions: FallbackEmbedder.DIMENSIONS,
        modelName: FallbackEmbedder.MODEL_NAME,
      });

      const embeddings = await this.fallback.embed(texts);

      return {
        embeddings,
        provider: 'fallback',
        dimensions: FallbackEmbedder.DIMENSIONS,
        model: FallbackEmbedder.MODEL_NAME,
      };
    }
  }

  async dispose(): Promise<void> {
    await this.fallback.dispose();
  }
}
