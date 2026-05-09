import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useAnswerStream } from '@/hooks/use-answer-stream';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

function makeSSEStream(events: Array<{ event: string; data: unknown }>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const { event, data } of events) {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      }
      controller.close();
    },
  });
}

describe('useAnswerStream', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('accumulates chunks and sources from SSE stream', async () => {
    const sources = [{ documentId: 'doc-1', name: 'src/foo.ts', score: 0.9, used: true }];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'answer:sources', data: { collectionId: 'col-1', chunks: sources } },
          { event: 'answer:chunk', data: { collectionId: 'col-1', content: 'Hello' } },
          { event: 'answer:chunk', data: { collectionId: 'col-1', content: ' world' } },
          { event: 'answer:done', data: { collectionId: 'col-1', totalTokens: 10 } },
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const { result } = renderHook(() => useAnswerStream('col-1'), { wrapper });
    await act(async () => { await result.current.ask('What is foo?'); });
    await waitFor(() => expect(result.current.state).toBe('done'));
    expect(result.current.streamingContent).toBe('Hello world');
    expect(result.current.sources.length).toBe(1);
    expect(result.current.sources[0]).toMatchObject({ documentId: 'doc-1', used: true });
  });

  it('sets state to error when answer:error event received', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'answer:error', data: { collectionId: 'col-1', error: 'Ollama unavailable' } },
        ]),
        { status: 200 },
      ),
    );

    const { result } = renderHook(() => useAnswerStream('col-1'), { wrapper });
    await act(async () => { await result.current.ask('What is foo?'); });
    await waitFor(() => expect(result.current.state).toBe('error'));
    expect(result.current.error).toBe('Ollama unavailable');
  });

  it('sets state to error on HTTP failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 500, statusText: 'Internal Server Error' }));

    const { result } = renderHook(() => useAnswerStream('col-1'), { wrapper });
    await act(async () => { await result.current.ask('What is foo?'); });
    await waitFor(() => expect(result.current.state).toBe('error'));
    expect(result.current.error).toContain('500');
  });

  it('reset() clears answer, sources, and error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'answer:chunk', data: { collectionId: 'col-1', content: 'Some answer' } },
          { event: 'answer:done', data: { collectionId: 'col-1', totalTokens: 5 } },
        ]),
        { status: 200 },
      ),
    );

    const { result } = renderHook(() => useAnswerStream('col-1'), { wrapper });
    await act(async () => { await result.current.ask('What is foo?'); });
    await waitFor(() => expect(result.current.state).toBe('done'));
    expect(result.current.streamingContent).toBe('Some answer');

    act(() => { result.current.reset(); });
    expect(result.current.state).toBe('idle');
    expect(result.current.streamingContent).toBe('');
    expect(result.current.sources.length).toBe(0);
    expect(result.current.error).toBeNull();
  });
});
