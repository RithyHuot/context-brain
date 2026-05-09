import { useMutation } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE } from '@/lib/constants';
import type { SearchPayload, SearchResponse } from '@/lib/types';

export function useSearch(collectionId: string) {
  return useMutation({
    mutationFn: (payload: SearchPayload) =>
      apiClient.post<SearchResponse>(`${API_BASE}/collections/${collectionId}/search`, payload),
  });
}
