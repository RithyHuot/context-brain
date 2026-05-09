import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { API_BASE, QUERY_KEYS } from '@/lib/constants';
import type { Document, DocumentChunk, PaginatedResponse, UpdateDocumentPayload } from '@/lib/types';

export function useDocuments(
  collectionId: string,
  params?: { limit?: number; offset?: number; status?: string; documentType?: string },
) {
  const { limit = 100, offset = 0, status, documentType } = params ?? {};
  return useQuery({
    queryKey: [...QUERY_KEYS.documents(collectionId), { limit, offset, status, documentType }],
    queryFn: () =>
      apiClient.get<PaginatedResponse<Document>>(
        `${API_BASE}/collections/${collectionId}/documents`,
        { limit, offset, ...(status && { status }), ...(documentType && { documentType }) },
      ),
    enabled: !!collectionId,
  });
}

export function useDocument(id: string) {
  return useQuery({
    queryKey: QUERY_KEYS.document(id),
    queryFn: () => apiClient.get<Document>(`${API_BASE}/documents/${id}`),
    enabled: !!id,
  });
}

export function useDocumentChunks(id: string) {
  return useQuery({
    queryKey: QUERY_KEYS.documentChunks(id),
    queryFn: () => apiClient.get<PaginatedResponse<DocumentChunk>>(`${API_BASE}/documents/${id}/chunks`),
    enabled: !!id,
  });
}

function inferDocumentType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (['ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'cs', 'rb', 'php'].includes(ext)) return 'code';
  if (['md', 'mdx', 'markdown'].includes(ext)) return 'markdown';
  if (ext === 'pdf') return 'pdf';
  return 'text';
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export function useUploadDocument(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new Error(`"${file.name}" exceeds the 50 MB limit (${(file.size / 1_048_576).toFixed(1)} MB)`);
      }
      const content = await file.text();
      return apiClient.post<Document>(`${API_BASE}/collections/${collectionId}/documents`, {
        name: file.name,
        content,
        mimeType: file.type || 'text/plain',
        documentType: inferDocumentType(file.name),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents(collectionId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collectionStats(collectionId) });
    },
  });
}

export function useDeleteDocument(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      apiClient.delete<null>(`${API_BASE}/documents/${documentId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents(collectionId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collectionStats(collectionId) });
    },
  });
}

export function useUpdateDocument(collectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateDocumentPayload }) =>
      apiClient.patch<Document>(`${API_BASE}/documents/${id}`, payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(QUERY_KEYS.document(updated.id), updated);
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents(collectionId) });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.collectionStats(collectionId) });
    },
  });
}
