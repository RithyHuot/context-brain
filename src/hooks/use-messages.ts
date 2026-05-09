import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE, QUERY_KEYS } from '@/lib/constants';
import type { ConversationMessage, PaginatedResponse } from '@/lib/types';

export function useMessages(
  conversationId: string | undefined,
  params?: { limit?: number; offset?: number },
) {
  const { limit = 50, offset = 0 } = params ?? {};
  return useQuery({
    queryKey: [...QUERY_KEYS.messages(conversationId ?? ''), { limit, offset }],
    queryFn: () =>
      apiClient.get<PaginatedResponse<ConversationMessage>>(
        `${API_BASE}/conversations/${conversationId}/messages`,
        { limit, offset },
      ),
    enabled: !!conversationId,
  });
}
