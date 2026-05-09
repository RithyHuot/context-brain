import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE, QUERY_KEYS } from '@/lib/constants';
import type { IndexingState, IndexTriggerResponse } from '@/lib/types';

export function useIndexingStatus(collectionId: string) {
  return useQuery({
    queryKey: QUERY_KEYS.indexingStatus(collectionId),
    queryFn: () => apiClient.get<IndexingState>(`${API_BASE}/collections/${collectionId}/index/status`),
    enabled: !!collectionId,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'processing' || status === 'queued') return 2_000;
      return 15_000;
    },
  });
}

export function useTriggerIndex(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<IndexTriggerResponse>(`${API_BASE}/collections/${collectionId}/index`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) }); },
  });
}

export function useTriggerFullReindex(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<IndexTriggerResponse>(`${API_BASE}/collections/${collectionId}/index/full`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) }); },
  });
}

export function useCancelIndexing(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<{ cancelled: boolean; jobsCancelled: number }>(`${API_BASE}/collections/${collectionId}/index/cancel`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) }); },
  });
}

export function useClearIndexCache(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.delete<null>(`${API_BASE}/collections/${collectionId}/index/cache`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(collectionId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents(collectionId) });
    },
  });
}
