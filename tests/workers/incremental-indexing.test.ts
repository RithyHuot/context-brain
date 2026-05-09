import { describe, it, expect, vi } from 'vitest';
import { shouldSkipDocument } from '../../src/workers/incremental-indexing.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('shouldSkipDocument', () => {
  it('should skip indexed documents', () => {
    expect(
      shouldSkipDocument({ status: 'indexed', contentHash: 'abc123' }),
    ).toBe(true);
  });

  it('should NOT skip unprocessed documents', () => {
    expect(
      shouldSkipDocument({ status: 'unprocessed', contentHash: 'abc123' }),
    ).toBe(false);
  });

  it('should NOT skip error documents', () => {
    expect(
      shouldSkipDocument({ status: 'error', contentHash: 'abc123' }),
    ).toBe(false);
  });

  it('should NOT skip processing documents (stale lock recovery)', () => {
    expect(
      shouldSkipDocument({ status: 'processing', contentHash: 'abc123' }),
    ).toBe(false);
  });

  it('should NOT skip archived documents', () => {
    expect(
      shouldSkipDocument({ status: 'archived', contentHash: null }),
    ).toBe(false);
  });
});
