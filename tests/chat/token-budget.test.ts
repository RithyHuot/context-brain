import { describe, it, expect } from 'vitest';
import {
  getModelCategory,
  getTokenBudget,
  getSectionBudgets,
  estimateTokens,
} from '../../src/chat/token-budget.js';

describe('token-budget', () => {
  describe('estimateTokens', () => {
    it('returns 0 for empty string', () => {
      expect(estimateTokens('')).toBe(0);
    });

    it('estimates tokens correctly (ceiling of length/4)', () => {
      expect(estimateTokens('hello')).toBe(2); // ceil(5/4) = 2
      expect(estimateTokens('hello world')).toBe(3); // ceil(11/4) = 3
      expect(estimateTokens('abcd')).toBe(1); // ceil(4/4) = 1
    });
  });

  describe('getModelCategory', () => {
    it('classifies Opus-class models as powerful', () => {
      expect(getModelCategory('claude-opus-4-0-20250514')).toBe('powerful');
      expect(getModelCategory('opus')).toBe('powerful');
    });

    it('classifies Sonnet-class models as balanced', () => {
      expect(getModelCategory('claude-sonnet-4-0-20250514')).toBe('balanced');
      expect(getModelCategory('sonnet')).toBe('balanced');
      expect(getModelCategory('qwen2.5-coder:14b')).toBe('balanced');
    });

    it('classifies Haiku-class and small models as fast', () => {
      expect(getModelCategory('claude-haiku-3-5-20241022')).toBe('fast');
      expect(getModelCategory('haiku')).toBe('fast');
      expect(getModelCategory('phi4-mini:3.8b')).toBe('fast');
    });

    it('defaults to balanced for unknown models', () => {
      expect(getModelCategory('some-unknown-model')).toBe('balanced');
      expect(getModelCategory(undefined)).toBe('balanced');
    });
  });

  describe('getTokenBudget', () => {
    it('returns 50000 for powerful', () => {
      expect(getTokenBudget('powerful')).toBe(50_000);
    });

    it('returns 30000 for balanced', () => {
      expect(getTokenBudget('balanced')).toBe(30_000);
    });

    it('returns 12000 for fast', () => {
      expect(getTokenBudget('fast')).toBe(12_000);
    });
  });

  describe('getSectionBudgets', () => {
    it('splits budget 40/20/40 for powerful', () => {
      const budgets = getSectionBudgets('powerful');
      expect(budgets.top).toBe(20_000);
      expect(budgets.middle).toBe(10_000);
      expect(budgets.bottom).toBe(20_000);
      expect(budgets.total).toBe(50_000);
    });

    it('splits budget 40/20/40 for balanced', () => {
      const budgets = getSectionBudgets('balanced');
      expect(budgets.top).toBe(12_000);
      expect(budgets.middle).toBe(6_000);
      expect(budgets.bottom).toBe(12_000);
      expect(budgets.total).toBe(30_000);
    });

    it('splits budget 40/20/40 for fast', () => {
      const budgets = getSectionBudgets('fast');
      expect(budgets.top).toBe(4_800);
      expect(budgets.middle).toBe(2_400);
      expect(budgets.bottom).toBe(4_800);
      expect(budgets.total).toBe(12_000);
    });
  });
});
