'use client';

import { useEffect, useState, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/lib/constants';
import type { SSEIndexStarted, SSEIndexCompleted, SSEIndexFailed } from '@/lib/types';

interface SSEState {
  isConnected: boolean;
  indexing: {
    status: 'idle' | 'processing' | 'completed' | 'failed';
    filesProcessed: number;
    totalFiles: number;
    durationMs?: number;
    error?: string;
  };
}

export function useSSE(collectionId: string | null) {
  const queryClient = useQueryClient();
  const eventSourceRef = useRef<EventSource | null>(null);
  const [state, setState] = useState<SSEState>({
    isConnected: false,
    indexing: { status: 'idle', filesProcessed: 0, totalFiles: 0 },
  });

  useEffect(() => {
    if (!collectionId) return;

    const url = `/api/sse?collectionId=${encodeURIComponent(collectionId)}`;
    const es = new EventSource(url);
    eventSourceRef.current = es;

    es.onopen = () => setState((prev) => ({ ...prev, isConnected: true }));
    es.onerror = () => setState((prev) => ({ ...prev, isConnected: false }));

    es.addEventListener('index:started', (event: MessageEvent) => {
      const data: SSEIndexStarted = JSON.parse(event.data);
      setState((prev) => ({ ...prev, indexing: { status: 'processing', filesProcessed: 0, totalFiles: data.totalFiles } }));
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) });
    });

    es.addEventListener('index:progress', (_event: MessageEvent) => {
      setState((prev) => ({
        ...prev,
        indexing: {
          ...prev.indexing,
          status: 'processing',
          filesProcessed: prev.indexing.filesProcessed + 1,
        },
      }));
    });

    es.addEventListener('index:completed', (event: MessageEvent) => {
      const data: SSEIndexCompleted = JSON.parse(event.data);
      setState((prev) => ({ ...prev, indexing: { status: 'completed', filesProcessed: data.filesProcessed, totalFiles: data.totalFiles, durationMs: data.durationMs } }));
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collectionStats(collectionId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents(collectionId) });
    });

    es.addEventListener('index:failed', (event: MessageEvent) => {
      const data: SSEIndexFailed = JSON.parse(event.data);
      setState((prev) => ({ ...prev, indexing: { ...prev.indexing, status: 'failed', error: data.error } }));
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) });
    });

    return () => {
      es.close();
      eventSourceRef.current = null;
      setState({ isConnected: false, indexing: { status: 'idle', filesProcessed: 0, totalFiles: 0 } });
    };
  }, [collectionId, queryClient]);

  return state;
}
