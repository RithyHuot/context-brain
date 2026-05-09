'use client';

import { useState, useCallback } from 'react';
import type {
  SSEAnswerChunk,
  SSEAnswerSources,
  SSEAnswerDone,
  SSEAnswerError,
  SSEAnswerToolCall,
  SSEAnswerToolResult,
  RerankerTier,
  StreamSegment,
} from '@/lib/types';
import {
  appendTextChunk,
  openToolCall,
  resolveToolCall,
  textOf,
} from '@/lib/stream-segments';

export type AnswerContextConfig = {
  topK?: number;
  similarityThreshold?: number;
  hydeEnabled?: boolean;
  mmrEnabled?: boolean;
  bypassCache?: boolean;
};

export type AnswerStreamState = 'idle' | 'streaming' | 'done' | 'error';

interface AnswerSource {
  documentId: string;
  name: string;
  score: number;
  used: boolean;
  content?: string;
}

export interface UseAnswerStreamReturn {
  state: AnswerStreamState;
  /** Concatenation of all text segments — legacy view for components that only render text. */
  streamingContent: string;
  /** Ordered interleaved view of text + tool-call segments. */
  segments: StreamSegment[];
  sources: AnswerSource[];
  rerankerTier: RerankerTier | null;
  cacheHit: boolean | null;
  latencyMs: number | null;
  error: string | null;
  ask: (query: string, contextConfig?: AnswerContextConfig) => Promise<void>;
  reset: () => void;
}

export function useAnswerStream(collectionId: string): UseAnswerStreamReturn {
  const [state, setState] = useState<AnswerStreamState>('idle');
  const [segments, setSegments] = useState<StreamSegment[]>([]);
  const [sources, setSources] = useState<AnswerSource[]>([]);
  const [rerankerTier, setRerankerTier] = useState<RerankerTier | null>(null);
  const [cacheHit, setCacheHit] = useState<boolean | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = useCallback(async (query: string, contextConfig?: AnswerContextConfig) => {
    setState('streaming');
    setSegments([]);
    setSources([]);
    setRerankerTier(null);
    setCacheHit(null);
    setLatencyMs(null);
    setError(null);

    try {
      const response = await fetch(`/api/collections/${collectionId}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, contextConfig }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = '';
      let currentData = '';

      const dispatchEvent = (event: string, rawData: string) => {
        try {
          const data = JSON.parse(rawData);
          switch (event) {
            case 'answer:chunk':
              setSegments((prev) => appendTextChunk(prev, (data as SSEAnswerChunk).content));
              break;
            case 'answer:tool_call': {
              const ev = data as SSEAnswerToolCall;
              setSegments((prev) => openToolCall(prev, { id: ev.toolCallId, name: ev.name, input: ev.input }));
              break;
            }
            case 'answer:tool_result': {
              const ev = data as SSEAnswerToolResult;
              setSegments((prev) =>
                resolveToolCall(prev, { id: ev.toolCallId, content: ev.content, isError: ev.isError }),
              );
              break;
            }
            case 'answer:provider_changed':
              setSegments([]);
              break;
            case 'answer:sources': {
              const payload = data as SSEAnswerSources;
              setSources(payload.chunks as AnswerSource[]);
              if (payload.rerankerTier !== undefined) setRerankerTier(payload.rerankerTier);
              if (payload.cacheHit !== undefined) setCacheHit(payload.cacheHit);
              if (payload.latencyMs !== undefined) setLatencyMs(payload.latencyMs);
              break;
            }
            case 'answer:done':
              void (data as SSEAnswerDone);
              setState('done');
              break;
            case 'answer:error':
              setError((data as SSEAnswerError).error);
              setState('error');
              break;
          }
        } catch { /* ignore malformed events */ }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('event: ')) {
            currentEvent = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            currentData = currentData ? currentData + '\n' + line.slice(6) : line.slice(6);
          } else if (line === '') {
            if (currentEvent && currentData) dispatchEvent(currentEvent, currentData);
            currentEvent = '';
            currentData = '';
          }
        }
      }

      setState((prev) => (prev === 'error' ? 'error' : 'done'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
      setState('error');
    }
  }, [collectionId]);

  const reset = useCallback(() => {
    setState('idle');
    setSegments([]);
    setSources([]);
    setRerankerTier(null);
    setCacheHit(null);
    setLatencyMs(null);
    setError(null);
  }, []);

  return {
    state,
    streamingContent: textOf(segments),
    segments,
    sources,
    rerankerTier,
    cacheHit,
    latencyMs,
    error,
    ask,
    reset,
  };
}
