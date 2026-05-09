import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCollections, useCollection, useCollectionStats, useCreateCollection, useUpdateCollection, useDeleteCollection } from '@/hooks/use-collections';
import { apiClient } from '@/lib/api-client';
import type { ReactNode } from 'react';

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useCollections', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('should fetch collections list', async () => {
    const mockData = { data: [{ id: '1', name: 'Test Collection' }], total: 1, limit: 100, offset: 0 };
    vi.mocked(apiClient.get).mockResolvedValue(mockData);
    const { result } = renderHook(() => useCollections(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockData);
    expect(apiClient.get).toHaveBeenCalledWith('/api/collections', { limit: 100, offset: 0 });
  });

  it('should fetch a single collection', async () => {
    const mockCollection = { id: '1', name: 'Test' };
    vi.mocked(apiClient.get).mockResolvedValue(mockCollection);
    const { result } = renderHook(() => useCollection('1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockCollection);
  });

  it('should fetch collection stats', async () => {
    const mockStats = { totalDocuments: 10, totalChunks: 100, lastSyncedAt: null };
    vi.mocked(apiClient.get).mockResolvedValue(mockStats);
    const { result } = renderHook(() => useCollectionStats('1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockStats);
  });

  it('should create a collection', async () => {
    const newCollection = { id: '2', name: 'New' };
    vi.mocked(apiClient.post).mockResolvedValue(newCollection);
    const { result } = renderHook(() => useCreateCollection(), { wrapper });
    result.current.mutate({ name: 'New' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(newCollection);
  });

  it('deletes a collection without force param by default', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue(null);
    const { result } = renderHook(() => useDeleteCollection(), { wrapper });
    result.current.mutate({ id: 'col-1' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.delete).toHaveBeenCalledWith('/api/collections/col-1', undefined);
  });

  it('passes force=true query param when force is true', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue(null);
    const { result } = renderHook(() => useDeleteCollection(), { wrapper });
    result.current.mutate({ id: 'col-1', force: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.delete).toHaveBeenCalledWith('/api/collections/col-1', { force: 'true' });
  });

  it('should update a collection without triggering full re-index when reindexRequired is false', async () => {
    const updatedCollection = { id: 'col-1', name: 'Updated', reindexRequired: false };
    vi.mocked(apiClient.put).mockResolvedValue(updatedCollection);
    const { result } = renderHook(() => useUpdateCollection('col-1'), { wrapper });
    result.current.mutate({ name: 'Updated' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.put).toHaveBeenCalledWith('/api/collections/col-1', { name: 'Updated' });
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('should trigger full re-index when reindexRequired is true', async () => {
    const updatedCollection = { id: 'col-1', name: 'Updated', reindexRequired: true };
    vi.mocked(apiClient.put).mockResolvedValue(updatedCollection);
    vi.mocked(apiClient.post).mockResolvedValue({});
    const { result } = renderHook(() => useUpdateCollection('col-1'), { wrapper });
    result.current.mutate({ name: 'Updated' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.post).toHaveBeenCalledWith('/api/collections/col-1/index/full', {});
  });
});
