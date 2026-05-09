import { describe, it, expect } from 'vitest';
import { parsePagination, paginatedResponse } from '../../src/lib/pagination.js';

describe('parsePagination', () => {
  it('returns defaults when no params provided', () => {
    const result = parsePagination({});
    expect(result).toEqual({ limit: 100, offset: 0 });
  });

  it('parses valid limit and offset', () => {
    const result = parsePagination({ limit: '50', offset: '10' });
    expect(result).toEqual({ limit: 50, offset: 10 });
  });

  it('clamps limit to max 500', () => {
    const result = parsePagination({ limit: '999' });
    expect(result).toEqual({ limit: 500, offset: 0 });
  });

  it('floors limit to 1', () => {
    const result = parsePagination({ limit: '0' });
    expect(result).toEqual({ limit: 1, offset: 0 });
  });

  it('floors offset to 0', () => {
    const result = parsePagination({ offset: '-5' });
    expect(result).toEqual({ limit: 100, offset: 0 });
  });

  it('handles non-numeric values by using defaults', () => {
    const result = parsePagination({ limit: 'abc', offset: 'xyz' });
    expect(result).toEqual({ limit: 100, offset: 0 });
  });
});

describe('paginatedResponse', () => {
  it('wraps data with pagination metadata', () => {
    const items = [{ id: '1' }, { id: '2' }];
    const result = paginatedResponse(items, 42, 10, 20);
    expect(result).toEqual({
      data: items,
      total: 42,
      limit: 10,
      offset: 20,
    });
  });
});
