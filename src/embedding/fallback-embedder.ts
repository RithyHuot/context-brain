import { logger } from '../lib/logger.js';

type Pipeline = {
  __call: (texts: string[], options?: Record<string, unknown>) => Promise<{ tolist: () => number[][] }>;
  dispose: () => Promise<void>;
};

/**
 * In-process fallback embedding using all-MiniLM-L6-v2 via @huggingface/transformers.
 *
 * Lazy-loaded on first use. CPU-only, 384 dimensions.
 * First call downloads ~23 MB model from HuggingFace Hub (cached at ~/.cache/huggingface/hub/).
 */
export class FallbackEmbedder {
  static readonly MODEL_NAME = 'all-MiniLM-L6-v2';
  static readonly DIMENSIONS = 384;

  private pipeline: Pipeline | null = null;
  private initPromise: Promise<Pipeline> | null = null;

  async embed(texts: string[]): Promise<number[][]> {
    const pipe = await this.getPipeline();

    const output = await pipe.__call(texts, {
      pooling: 'mean',
      normalize: true,
    });

    return output.tolist();
  }

  async dispose(): Promise<void> {
    if (this.pipeline) {
      await this.pipeline.dispose();
      this.pipeline = null;
      this.initPromise = null;
      logger.info('Fallback embedder disposed');
    }
  }

  private async getPipeline(): Promise<Pipeline> {
    if (this.pipeline) return this.pipeline;

    if (!this.initPromise) {
      this.initPromise = this.initPipeline();
    }

    return this.initPromise;
  }

  private async initPipeline(): Promise<Pipeline> {
    logger.info(
      'Loading fallback embedding model (all-MiniLM-L6-v2) -- first call may download ~23 MB',
    );
    const startMs = Date.now();

    const { pipeline } = await import('@huggingface/transformers');

    const pipe = (await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      dtype: 'fp32',
    })) as unknown as Pipeline;

    this.pipeline = pipe;
    logger.info(`Fallback embedding model loaded in ${Date.now() - startMs}ms`);

    return pipe;
  }
}
