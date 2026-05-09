import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useIndexingStatus,
  useTriggerIndex,
  useTriggerFullReindex,
  useCancelIndexing,
  useClearIndexCache,
} from '@/hooks/use-indexing';
import { apiClient } from '@/lib/api-client';
import type { ReactNode } from 'react';

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useIndexingStatus', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should fetch indexing status', async () => {
    const mockStatus = { collectionId: '1', status: 'idle', filesDiscovered: 0, filesProcessed: 0 };
    vi.mocked(apiClient.get).mockResolvedValue(mockStatus);
    const { result } = renderHook(() => useIndexingStatus('1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockStatus);
  });

  it('should trigger indexing', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ jobId: 'bull:123', message: 'Indexing started' });
    const { result } = renderHook(() => useTriggerIndex('1'), { wrapper });
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});

describe('useClearIndexCache', () => {
  beforeEach(() => vi.clearAllMocks());

  it('calls DELETE /api/collections/:id/index/cache', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue(null);

    const { result } = renderHook(() => useClearIndexCache('col-1'), { wrapper });
    result.current.mutate();

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.delete).toHaveBeenCalledWith('/api/collections/col-1/index/cache');
  });

  void useTriggerFullReindex; // keep import referenced
  void useCancelIndexing;
});
