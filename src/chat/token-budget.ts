import type { ModelCategory } from './types.js';

/** Estimate token count from character length (~4 chars per token). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/** Total token budgets by model category. */
const TOKEN_BUDGETS: Record<ModelCategory, number> = {
  powerful: 50_000,
  balanced: 30_000,
  fast: 12_000,
};

/** Model name patterns mapped to categories. */
const MODEL_PATTERNS: Array<{ pattern: RegExp; category: ModelCategory }> = [
  // Powerful (Opus-class)
  { pattern: /opus/i, category: 'powerful' },
  // Fast (Haiku-class and small models)
  { pattern: /haiku/i, category: 'fast' },
  { pattern: /phi4-mini/i, category: 'fast' },
  { pattern: /\b[0-3](\.\d+)?b\b/i, category: 'fast' }, // Models <= 3B params
  // Balanced (Sonnet-class, medium models, default)
  { pattern: /sonnet/i, category: 'balanced' },
  { pattern: /gemini/i, category: 'balanced' },
  { pattern: /qwen/i, category: 'balanced' },
  { pattern: /llama/i, category: 'balanced' },
];

/**
 * Classify a model name into a category.
 * Returns 'balanced' for unknown models.
 */
export function getModelCategory(model?: string): ModelCategory {
  if (!model) return 'balanced';

  for (const { pattern, category } of MODEL_PATTERNS) {
    if (pattern.test(model)) return category;
  }

  return 'balanced';
}

/** Get total token budget for a model category. */
export function getTokenBudget(category: ModelCategory): number {
  return TOKEN_BUDGETS[category];
}

/** Section-level budgets derived from the model category (40/20/40 split). */
export interface SectionBudgets {
  top: number;
  middle: number;
  bottom: number;
  total: number;
}

/** Calculate section budgets for a model category. */
export function getSectionBudgets(category: ModelCategory): SectionBudgets {
  const total = TOKEN_BUDGETS[category];
  return {
    top: Math.floor(total * 0.4),
    middle: Math.floor(total * 0.2),
    bottom: Math.floor(total * 0.4),
    total,
  };
}
