import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useChatStream } from '@/hooks/use-chat-stream';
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

describe('useChatStream', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('starts idle', () => {
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    expect(result.current.state).toBe('idle');
    expect(result.current.streamingContent).toBe('');
    expect(result.current.segments).toEqual([]);
    expect(result.current.sources).toEqual([]);
  });

  it('keeps streamed content visible after chat:done so the UI has no blank gap while refetch runs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'chat:sources', data: { conversationId: 'conv-1', chunks: [] } },
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: 'Hello' } },
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: ' world' } },
          { event: 'chat:done', data: { conversationId: 'conv-1', totalTokens: 3 } },
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });
    await waitFor(() => expect(result.current.state).toBe('done'));
    // Segments persist through chat:done — the caller's reset() clears them
    // after awaiting the messages refetch, so the bubble never flickers to blank.
    expect(result.current.streamingContent).toBe('Hello world');
  });

  it('reset() clears segments after a completed stream', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: 'Hi' } },
          { event: 'chat:done', data: { conversationId: 'conv-1', totalTokens: 1 } },
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });
    await waitFor(() => expect(result.current.state).toBe('done'));
    expect(result.current.streamingContent).toBe('Hi');
    act(() => { result.current.reset(); });
    expect(result.current.streamingContent).toBe('');
    expect(result.current.state).toBe('idle');
  });

  it('sets error state on chat:error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(makeSSEStream([{ event: 'chat:error', data: { conversationId: 'conv-1', error: 'Ollama unavailable' } }]), { status: 200 }),
    );
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });
    await waitFor(() => expect(result.current.state).toBe('error'));
    expect(result.current.error).toBe('Ollama unavailable');
  });

  it('captures sources from chat:sources event', async () => {
    const sources = [{ documentId: 'doc-1', name: 'src/foo.ts', score: 0.9 }];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(makeSSEStream([{ event: 'chat:sources', data: { conversationId: 'conv-1', chunks: sources } }, { event: 'chat:done', data: { conversationId: 'conv-1', totalTokens: 0 } }]), { status: 200 }),
    );
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });
    await waitFor(() => expect(result.current.state).toBe('done'));
    expect(result.current.sources).toEqual(sources);
  });

  it('forwards content field from chat:sources chunks', async () => {
    const sources = [{ documentId: 'doc-1', name: 'src/foo.ts', score: 0.9, used: true, content: 'const x = 1;' }];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(makeSSEStream([{ event: 'chat:sources', data: { conversationId: 'conv-1', chunks: sources } }, { event: 'chat:done', data: { conversationId: 'conv-1', totalTokens: 0 } }]), { status: 200 }),
    );
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });
    await waitFor(() => expect(result.current.state).toBe('done'));
    expect(result.current.sources[0]).toMatchObject({ content: 'const x = 1;', used: true });
  });

  it('errors on non-200 response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 500 }));
    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });
    await waitFor(() => expect(result.current.state).toBe('error'));
  });

  it('builds interleaved segments from text and tool-call events in order', async () => {
    // Omit chat:done so the hook keeps segments populated at stream close —
    // chat:done clears segments as the persisted message takes over.
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: 'Looking.' } },
          {
            event: 'chat:tool_call',
            data: {
              conversationId: 'conv-1', toolCallId: 't1',
              name: 'mcp__context-brain__find_symbol', input: { symbolName: 'spawnCli' },
            },
          },
          {
            event: 'chat:tool_result',
            data: {
              conversationId: 'conv-1', toolCallId: 't1',
              content: '[{"file":"src/chat/cli-spawner.ts"}]', isError: false,
            },
          },
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: 'Found.' } },
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });

    const segs = result.current.segments;
    expect(segs.map((s) => s.kind)).toEqual(['text', 'tool_call', 'text']);
    expect((segs[0] as { content: string }).content).toBe('Looking.');
    expect((segs[1] as { status: string; name: string }).status).toBe('resolved');
    expect((segs[1] as { status: string; name: string }).name).toBe('mcp__context-brain__find_symbol');
    expect((segs[2] as { content: string }).content).toBe('Found.');
    // textOf is exposed via streamingContent — only text segments concatenated, in order.
    expect(result.current.streamingContent).toBe('Looking.Found.');
  });

  it('discards partial state on chat:provider_changed (Claude → Ollama fallback)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSSEStream([
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: 'Claude output' } },
          { event: 'chat:provider_changed', data: { conversationId: 'conv-1', provider: 'ollama' } },
          { event: 'chat:chunk', data: { conversationId: 'conv-1', content: 'Ollama fresh' } },
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const { result } = renderHook(() => useChatStream('conv-1'), { wrapper });
    await act(async () => { await result.current.sendMessage('hello'); });

    // After provider_changed, Claude's accumulated text is dropped; only
    // Ollama's post-change output remains.
    expect(result.current.streamingContent).toBe('Ollama fresh');
  });
});
