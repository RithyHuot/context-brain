import type { RerankerInput, RerankerResult, Reranker } from './types.js';

type TokenizerCallable = (
  text: string | string[],
  options?: {
    text_pair?: string | string[];
    padding?: boolean | string;
    truncation?: boolean;
  },
) => Record<string, unknown>;

type ModelCallable = (
  inputs: Record<string, unknown>,
) => Promise<{ logits: { data: Float32Array | number[]; dims: readonly number[] } }>;

const MODEL_ID = 'cross-encoder/ms-marco-MiniLM-L-6-v2';

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Tier 2 — In-process cross-encoder reranker.
 *
 * Uses ms-marco-MiniLM-L-6-v2 via @huggingface/transformers, loaded as
 * AutoModelForSequenceClassification so we can read the raw logit directly.
 *
 * The `text-classification` pipeline cannot be used here: this model has
 * num_labels=1 (a single relevance logit), and the pipeline saturates that
 * single output to {label:'LABEL_0', score:1} for every pair, destroying the
 * relevance signal.
 *
 * Lazy-loaded on first use — the model is downloaded from Hugging Face Hub
 * on first call (~23MB) and cached at ~/.cache/huggingface/hub/.
 *
 * Runs in the Node.js process. CPU-only; slower than the Nemotron sidecar
 * but always available as a fallback.
 */
export class Tier2InProcessReranker implements Reranker {
  private tokenizer: TokenizerCallable | null = null;
  private model: ModelCallable | null = null;
  private loadingPromise: Promise<[TokenizerCallable, ModelCallable]> | null = null;

  private async getModel(): Promise<[TokenizerCallable, ModelCallable]> {
    if (this.tokenizer && this.model) return [this.tokenizer, this.model];

    // Prevent duplicate loading from concurrent calls.
    // Note: if load() rejects, loadingPromise stays set to the rejected
    // promise — all future getModel() calls will immediately re-reject without
    // retrying. This is intentional: a failed model load is unrecoverable for this
    // instance; the RerankerChain catches the error and falls through to Tier 3.
    if (!this.loadingPromise) {
      this.loadingPromise = this.load();
    }

    const [tokenizer, model] = await this.loadingPromise;
    this.tokenizer = tokenizer;
    this.model = model;
    return [tokenizer, model];
  }

  private async load(): Promise<[TokenizerCallable, ModelCallable]> {
    const { AutoTokenizer, AutoModelForSequenceClassification } = await import('@huggingface/transformers');
    const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
    const model = await AutoModelForSequenceClassification.from_pretrained(MODEL_ID, { dtype: 'fp32' });
    return [tokenizer as unknown as TokenizerCallable, model as unknown as ModelCallable];
  }

  async rerank(input: RerankerInput): Promise<RerankerResult> {
    const { query, chunks } = input;

    if (chunks.length === 0) {
      return { scores: [], tier: 2 };
    }

    const [tokenizer, model] = await this.getModel();

    // Batched inference: all (query, passage) pairs in one forward pass.
    const queries = chunks.map(() => query);
    const passages = chunks.map((c) => c.content);
    const encoded = tokenizer(queries, {
      text_pair: passages,
      padding: true,
      truncation: true,
    });
    const { logits } = await model(encoded);

    // logits has shape [chunks.length, 1] for this single-logit regression model.
    // Apply sigmoid so scores sit in [0, 1], matching what downstream consumers
    // (rerankerThreshold, heuristic boosts, MMR) expect.
    const raw = Array.from(logits.data as ArrayLike<number>);
    const scores = chunks.map((chunk, i) => ({
      chunkId: chunk.chunkId,
      score: sigmoid(raw[i]),
    }));

    return { scores, tier: 2 };
  }
}
