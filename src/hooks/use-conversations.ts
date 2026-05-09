import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE, QUERY_KEYS } from '@/lib/constants';
import type { Conversation, CreateConversationPayload, PaginatedResponse } from '@/lib/types';

export function useConversations(
  collectionId?: string,
  params?: { status?: string; limit?: number; offset?: number },
) {
  const { status, limit = 20, offset = 0 } = params ?? {};
  return useQuery({
    queryKey: [...QUERY_KEYS.conversations, { collectionId, status, limit, offset }],
    queryFn: () =>
      apiClient.get<PaginatedResponse<Conversation>>(`${API_BASE}/conversations`, {
        ...(collectionId && { collectionId }),
        ...(status && { status }),
        limit,
        offset,
      }),
  });
}

export function useConversation(id: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.conversation(id ?? ''),
    queryFn: () => apiClient.get<Conversation>(`${API_BASE}/conversations/${id}`),
    enabled: !!id,
  });
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateConversationPayload) =>
      apiClient.post<Conversation>(`${API_BASE}/conversations`, payload),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: QUERY_KEYS.conversations }); },
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`${API_BASE}/conversations/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: QUERY_KEYS.conversations }); },
  });
}
