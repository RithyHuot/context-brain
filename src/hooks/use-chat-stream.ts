'use client';

import { useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/lib/constants';
import type {
  SSEChatChunk,
  SSEChatSources,
  SSEChatError,
  SSEChatToolCall,
  SSEChatToolResult,
  StreamSegment,
  SendMessagePayload,
} from '@/lib/types';
import {
  appendTextChunk,
  openToolCall,
  resolveToolCall,
  textOf,
} from '@/lib/stream-segments';

export type ChatStreamState = 'idle' | 'streaming' | 'done' | 'error';

interface ChatSource { documentId: string; name: string; score: number; used?: boolean; content?: string; }

export interface UseChatStreamReturn {
  state: ChatStreamState;
  /** Concatenation of all text segments — legacy view for components that only render text. */
  streamingContent: string;
  /** Ordered interleaved view of text + tool-call segments. */
  segments: StreamSegment[];
  sources: ChatSource[];
  error: string | null;
  sendMessage: (content: string, contextConfig?: SendMessagePayload['contextConfig']) => Promise<void>;
  reset: () => void;
}

export function useChatStream(conversationId: string): UseChatStreamReturn {
  const [state, setState] = useState<ChatStreamState>('idle');
  const [segments, setSegments] = useState<StreamSegment[]>([]);
  const [sources, setSources] = useState<ChatSource[]>([]);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const sendMessage = useCallback(async (content: string, contextConfig?: SendMessagePayload['contextConfig']) => {
    setState('streaming');
    setSegments([]);
    setSources([]);
    setError(null);

    try {
      const response = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, contextConfig }),
      });

      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}: ${response.statusText}`);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = '';
      let currentData = '';

      const dispatchEvent = (event: string, rawData: string) => {
        try {
          const data = JSON.parse(rawData);
          switch (event) {
            case 'chat:chunk':
              setSegments((prev) => appendTextChunk(prev, (data as SSEChatChunk).content));
              break;
            case 'chat:tool_call': {
              const ev = data as SSEChatToolCall;
              setSegments((prev) => openToolCall(prev, { id: ev.toolCallId, name: ev.name, input: ev.input }));
              break;
            }
            case 'chat:tool_result': {
              const ev = data as SSEChatToolResult;
              setSegments((prev) =>
                resolveToolCall(prev, { id: ev.toolCallId, content: ev.content, isError: ev.isError }),
              );
              break;
            }
            case 'chat:provider_changed':
              // Mid-stream fallback — discard any text/tool-call state from the previous provider.
              setSegments([]);
              break;
            case 'chat:sources':
              setSources((data as SSEChatSources).chunks as ChatSource[]);
              break;
            case 'chat:done':
              // Don't clear segments here — ChatMessageList keeps rendering
              // them until `reset()` runs in the caller's `finally` after
              // `await refetch()` has loaded the persisted message. Otherwise
              // the UI goes blank between stream-end and refetch-resolution,
              // which users read as "response lost until page refresh".
              setState('done');
              queryClient.invalidateQueries({ queryKey: QUERY_KEYS.messages(conversationId) });
              break;
            case 'chat:error':
              setError((data as SSEChatError).error);
              setState('error');
              break;
          }
        } catch { /* ignore malformed */ }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('event: ')) { currentEvent = line.slice(7).trim(); }
          else if (line.startsWith('data: ')) { currentData = currentData ? currentData + '\n' + line.slice(6) : line.slice(6); }
          else if (line === '') { if (currentEvent && currentData) dispatchEvent(currentEvent, currentData); currentEvent = ''; currentData = ''; }
        }
      }

      setState((prev) => (prev === 'error' ? 'error' : 'done'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
      setState('error');
    }
  }, [conversationId, queryClient]);

  const reset = useCallback(() => {
    setSegments([]);
    setState('idle');
    setSources([]);
    setError(null);
  }, []);

  return {
    state,
    streamingContent: textOf(segments),
    segments,
    sources,
    error,
    sendMessage,
    reset,
  };
}
