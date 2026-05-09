import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMessages } from '@/hooks/use-messages';
import { apiClient } from '@/lib/api-client';
import type { ReactNode } from 'react';

vi.mock('@/lib/api-client', () => ({ apiClient: { get: vi.fn() } }));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useMessages', () => {
  it('fetches messages for a conversation', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: '1', role: 'user', content: 'Hi' }], total: 1 });
    const { result } = renderHook(() => useMessages('conv-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.data[0]?.content).toBe('Hi');
  });

  it('does not fetch when conversationId is undefined', () => {
    const { result } = renderHook(() => useMessages(undefined), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });
});
