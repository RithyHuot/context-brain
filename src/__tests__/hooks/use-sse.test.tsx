import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSSE } from '@/hooks/use-sse';
import type { ReactNode } from 'react';

let mockEs: MockEventSource | null = null;

class MockEventSource {
  url: string;
  listeners: Record<string, ((event: MessageEvent) => void)[]> = {};
  onopen: (() => void) | null = null;
  onerror: ((err: Event) => void) | null = null;
  readyState = 1;

  constructor(url: string) {
    this.url = url;
    mockEs = this;
    setTimeout(() => this.onopen?.(), 0);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }

  removeEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter((l) => l !== listener);
  }

  close() { this.readyState = 2; }

  _emit(type: string, data: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    this.listeners[type]?.forEach((l) => l(event));
  }
}

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useSSE', () => {
  let originalEventSource: typeof EventSource;

  beforeEach(() => {
    mockEs = null;
    originalEventSource = globalThis.EventSource;
    (globalThis as unknown as Record<string, unknown>).EventSource = MockEventSource;
  });

  afterEach(() => {
    (globalThis as unknown as Record<string, unknown>).EventSource = originalEventSource;
  });

  it('should connect to SSE endpoint with collectionId', async () => {
    const { result } = renderHook(() => useSSE('collection-1'), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));
  });

  it('should update indexing state on index:started', async () => {
    const { result } = renderHook(() => useSSE('collection-1'), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    act(() => {
      mockEs!._emit('index:started', { collectionId: 'collection-1', totalFiles: 10 });
    });

    expect(result.current.indexing.status).toBe('processing');
    expect(result.current.indexing.totalFiles).toBe(10);
    expect(result.current.indexing.filesProcessed).toBe(0);
  });

  it('should update filesProcessed on index:progress', async () => {
    const { result } = renderHook(() => useSSE('collection-1'), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    act(() => {
      mockEs!._emit('index:started', { collectionId: 'collection-1', totalFiles: 10 });
    });
    act(() => {
      mockEs!._emit('index:progress', { collectionId: 'collection-1', documentId: 'doc-1', chunksCreated: 3 });
    });

    expect(result.current.indexing.status).toBe('processing');
    expect(result.current.indexing.filesProcessed).toBe(1);
    expect(result.current.indexing.totalFiles).toBe(10);
  });

  it('should set completed state on index:completed', async () => {
    const { result } = renderHook(() => useSSE('collection-1'), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    act(() => {
      mockEs!._emit('index:completed', { collectionId: 'collection-1', filesProcessed: 10, totalFiles: 10, durationMs: 1234 });
    });

    expect(result.current.indexing.status).toBe('completed');
    expect(result.current.indexing.filesProcessed).toBe(10);
    expect(result.current.indexing.durationMs).toBe(1234);
  });

  it('should set failed state on index:failed', async () => {
    const { result } = renderHook(() => useSSE('collection-1'), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    act(() => {
      mockEs!._emit('index:failed', { collectionId: 'collection-1', error: 'disk full' });
    });

    expect(result.current.indexing.status).toBe('failed');
    expect(result.current.indexing.error).toBe('disk full');
  });

  it('should reset state on disconnect and set isConnected false', () => {
    const { result, unmount } = renderHook(() => useSSE('collection-1'), { wrapper });
    unmount();
    expect(result.current.isConnected).toBe(false);
    expect(result.current.indexing.status).toBe('idle');
  });

  it('should not connect when collectionId is null', () => {
    renderHook(() => useSSE(null), { wrapper });
    expect(mockEs).toBeNull();
  });
});
