import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSearch } from '@/hooks/use-search';
import { apiClient } from '@/lib/api-client';
import type { ReactNode } from 'react';

vi.mock('@/lib/api-client', () => ({ apiClient: { post: vi.fn() } }));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useSearch', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should execute a search mutation', async () => {
    const mockResults = { results: [{ chunkId: '1', documentId: 'd1', content: 'test code', score: 0.95, metadata: null }], totalCandidates: 50, rerankerTier: 2, cacheHit: false, latencyMs: 120 };
    vi.mocked(apiClient.post).mockResolvedValue(mockResults);
    const { result } = renderHook(() => useSearch('collection-1'), { wrapper });
    result.current.mutate({ query: 'authentication' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockResults);
    expect(apiClient.post).toHaveBeenCalledWith('/api/collections/collection-1/search', { query: 'authentication' });
  });
});
