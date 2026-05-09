import { describe, it, expect } from 'vitest';
import {
  applyHeuristicBoosts,
  buildKeywordPattern,
  applyKeywordBoost,
  applyRecencyBoost,
  applyFrequencyBoost,
  type BoostableChunk,
} from '../../src/retrieval/heuristic-boosts.js';

describe('buildKeywordPattern', () => {
  it('uses word boundary for word-character symbols', () => {
    const pattern = buildKeywordPattern('handleClick');
    expect(pattern.test('function handleClick() {}')).toBe(true);
    expect(pattern.test('handleClickEvent')).toBe(false); // no partial match
    expect(pattern.test('onhandleClick')).toBe(false); // no prefix match
  });

  it('uses punctuation boundary for prefixed symbols like @Component', () => {
    const pattern = buildKeywordPattern('@Component');
    expect(pattern.test('@Component({ selector: "app" })')).toBe(true);
    expect(pattern.test('the @Component decorator')).toBe(true);
    expect(pattern.test('Component')).toBe(false); // must have @
  });

  it('uses punctuation boundary for $ prefixed symbols', () => {
    const pattern = buildKeywordPattern('$watch');
    expect(pattern.test('scope.$watch("name")')).toBe(true);
    expect(pattern.test('$watch on scope')).toBe(true);
  });

  it('escapes regex special characters in the symbol', () => {
    const pattern = buildKeywordPattern('Array.from');
    expect(pattern.test('Array.from([1,2,3])')).toBe(true);
  });
});

describe('applyKeywordBoost', () => {
  it('applies 1.5x boost for each keyword match, capped at 1.0', () => {
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'function handleAuth(req, res) { validateToken(req) }',
    };

    const boosted = applyKeywordBoost(chunk, ['handleAuth', 'validateToken']);
    // 0.5 * 1.5 * 1.5 = 1.125, capped at 1.0
    expect(boosted.score).toBe(1.0);
  });

  it('applies 1.5x for single keyword match', () => {
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'function handleAuth(req) {}',
    };

    const boosted = applyKeywordBoost(chunk, ['handleAuth']);
    expect(boosted.score).toBeCloseTo(0.75, 5); // 0.5 * 1.5
  });

  it('does not boost when keyword is not present', () => {
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'function formatDate() {}',
    };

    const boosted = applyKeywordBoost(chunk, ['handleAuth']);
    expect(boosted.score).toBe(0.5);
  });

  it('returns original score when no keywords provided', () => {
    const chunk: BoostableChunk = { chunkId: 'a', score: 0.6, content: 'test' };
    const boosted = applyKeywordBoost(chunk, []);
    expect(boosted.score).toBe(0.6);
  });
});

describe('applyRecencyBoost', () => {
  it('applies 1.2x boost for files modified within 24 hours', () => {
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'test',
      lastModified: oneHourAgo,
    };

    const boosted = applyRecencyBoost(chunk);
    expect(boosted.score).toBeCloseTo(0.6, 5); // 0.5 * 1.2
  });

  it('does not boost files older than 24 hours', () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'test',
      lastModified: twoDaysAgo,
    };

    const boosted = applyRecencyBoost(chunk);
    expect(boosted.score).toBe(0.5);
  });

  it('does not boost when lastModified is undefined', () => {
    const chunk: BoostableChunk = { chunkId: 'a', score: 0.5, content: 'test' };
    const boosted = applyRecencyBoost(chunk);
    expect(boosted.score).toBe(0.5);
  });

  it('caps score at 1.0 after boost', () => {
    const now = new Date();
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.9,
      content: 'test',
      lastModified: now,
    };
    const boosted = applyRecencyBoost(chunk);
    expect(boosted.score).toBeLessThanOrEqual(1.0);
  });
});

describe('applyFrequencyBoost', () => {
  it('applies 1.1x boost for files with 5+ commits in 30 days', () => {
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'test',
      commitCount30d: 6,
    };

    const boosted = applyFrequencyBoost(chunk);
    expect(boosted.score).toBeCloseTo(0.55, 5); // 0.5 * 1.1
  });

  it('does not boost files with fewer than 5 commits', () => {
    const chunk: BoostableChunk = {
      chunkId: 'a',
      score: 0.5,
      content: 'test',
      commitCount30d: 4,
    };

    const boosted = applyFrequencyBoost(chunk);
    expect(boosted.score).toBe(0.5);
  });

  it('does not boost when commitCount30d is undefined', () => {
    const chunk: BoostableChunk = { chunkId: 'a', score: 0.5, content: 'test' };
    const boosted = applyFrequencyBoost(chunk);
    expect(boosted.score).toBe(0.5);
  });
});

describe('applyHeuristicBoosts', () => {
  it('applies all boosts in order: keyword, recency, frequency', () => {
    const now = new Date();
    const chunks: BoostableChunk[] = [
      {
        chunkId: 'a',
        score: 0.3,
        content: 'function handleAuth(req) { validateToken() }',
        lastModified: now,
        commitCount30d: 10,
      },
    ];

    const boosted = applyHeuristicBoosts(chunks, ['handleAuth']);
    // 0.3 * 1.5 (keyword) = 0.45 * 1.2 (recency) = 0.54 * 1.1 (frequency) = 0.594
    expect(boosted[0].score).toBeCloseTo(0.594, 2);
  });

  it('caps final score at 1.0', () => {
    const now = new Date();
    const chunks: BoostableChunk[] = [
      {
        chunkId: 'a',
        score: 0.8,
        content: 'handleAuth validateToken',
        lastModified: now,
        commitCount30d: 10,
      },
    ];

    const boosted = applyHeuristicBoosts(chunks, ['handleAuth', 'validateToken']);
    expect(boosted[0].score).toBeLessThanOrEqual(1.0);
  });
});
