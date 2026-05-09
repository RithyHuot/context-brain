import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SearchResults } from '@/components/search-results';
import type { SearchResponse } from '@/lib/types';

const mockResponse: SearchResponse = {
  results: [
    { chunkId: '1', documentId: 'd1', content: 'function handleAuth() { ... }', score: 0.95, metadata: { filepath: 'src/auth.ts', language: 'typescript' } },
    { chunkId: '2', documentId: 'd2', content: "def login():\n    pass", score: 0.82, metadata: { filepath: 'src/auth.py', language: 'python' } },
  ],
  totalCandidates: 100, rerankerTier: 2, cacheHit: false, latencyMs: 85,
};

describe('SearchResults', () => {
  it('should render all results', () => {
    render(<SearchResults response={mockResponse} />);
    expect(screen.getByText('src/auth.ts')).toBeInTheDocument();
    expect(screen.getByText('src/auth.py')).toBeInTheDocument();
  });

  it('should show search metadata', () => {
    render(<SearchResults response={mockResponse} />);
    expect(screen.getByText(/2 results/)).toBeInTheDocument();
    expect(screen.getByText(/85ms/)).toBeInTheDocument();
  });

  it('should show empty state when no results', () => {
    const empty: SearchResponse = { results: [], totalCandidates: 0, rerankerTier: 3, cacheHit: false, latencyMs: 10 };
    render(<SearchResults response={empty} />);
    expect(screen.getByText(/no results found/i)).toBeInTheDocument();
  });
});
