import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useConversations, useCreateConversation, useDeleteConversation } from '@/hooks/use-conversations';
import { apiClient } from '@/lib/api-client';
import type { ReactNode } from 'react';

vi.mock('@/lib/api-client', () => ({ apiClient: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useConversations', () => {
  it('fetches conversations', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: '1', title: 'Test' }], total: 1, limit: 20, offset: 0 });
    const { result } = renderHook(() => useConversations(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.data).toHaveLength(1);
  });

  it('passes collectionId as query param', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [], total: 0, limit: 20, offset: 0 });
    renderHook(() => useConversations('col-1'), { wrapper });
    await waitFor(() =>
      expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith(
        '/api/conversations',
        expect.objectContaining({ collectionId: 'col-1' }),
      ),
    );
  });

  it('passes status filter when provided', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [], total: 0, limit: 20, offset: 0 });
    renderHook(() => useConversations(undefined, { status: 'active' }), { wrapper });
    await waitFor(() =>
      expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith(
        '/api/conversations',
        expect.objectContaining({ status: 'active' }),
      ),
    );
  });
});

describe('useCreateConversation', () => {
  it('posts to /api/conversations', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ id: '2', collectionId: 'col-1' });
    const { result } = renderHook(() => useCreateConversation(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ collectionId: 'col-1' }); });
    expect(vi.mocked(apiClient.post)).toHaveBeenCalledWith('/api/conversations', { collectionId: 'col-1' });
  });
});

describe('useDeleteConversation', () => {
  it('deletes the conversation', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue(null);
    const { result } = renderHook(() => useDeleteConversation(), { wrapper });
    await act(async () => { await result.current.mutateAsync('conv-1'); });
    expect(vi.mocked(apiClient.delete)).toHaveBeenCalledWith('/api/conversations/conv-1');
  });
});
