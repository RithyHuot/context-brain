import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE, QUERY_KEYS } from '@/lib/constants';
import type {
  Collection,
  CollectionStats,
  CreateCollectionPayload,
  UpdateCollectionPayload,
  UpdateCollectionResponse,
  PaginatedResponse,
} from '@/lib/types';

export function useCollections(limit = 100, offset = 0) {
  return useQuery({
    queryKey: [...QUERY_KEYS.collections, { limit, offset }],
    queryFn: () =>
      apiClient.get<PaginatedResponse<Collection>>(`${API_BASE}/collections`, { limit, offset }),
  });
}

export function useCollection(id: string) {
  return useQuery({
    queryKey: QUERY_KEYS.collection(id),
    queryFn: () => apiClient.get<Collection>(`${API_BASE}/collections/${id}`),
    enabled: !!id,
  });
}

export function useCollectionStats(id: string) {
  return useQuery({
    queryKey: QUERY_KEYS.collectionStats(id),
    queryFn: () => apiClient.get<CollectionStats>(`${API_BASE}/collections/${id}/stats`),
    enabled: !!id,
    refetchInterval: 10_000,
  });
}

export function useCreateCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateCollectionPayload) =>
      apiClient.post<Collection>(`${API_BASE}/collections`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collections });
    },
  });
}

export function useUpdateCollection(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateCollectionPayload) =>
      apiClient.put<UpdateCollectionResponse>(`${API_BASE}/collections/${id}`, payload),
    onSuccess: async (data) => {
      queryClient.setQueryData(QUERY_KEYS.collection(id), data);
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collections });
      if (data.reindexRequired) {
        await apiClient.post(`${API_BASE}/collections/${id}/index/full`, {});
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.indexingStatus(id) });
      }
    },
  });
}

export function useDeleteCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, force }: { id: string; force?: boolean }) =>
      apiClient.delete<null>(`${API_BASE}/collections/${id}`, force ? { force: 'true' } : undefined),
    onSuccess: (_, { id }) => {
      queryClient.removeQueries({ queryKey: QUERY_KEYS.collection(id) });
      queryClient.removeQueries({ queryKey: QUERY_KEYS.collectionStats(id) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collections });
    },
  });
}
