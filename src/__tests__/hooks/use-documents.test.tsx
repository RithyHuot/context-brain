import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useDocuments, useDocument, useUploadDocument, useDeleteDocument, useUpdateDocument } from '@/hooks/use-documents';
import { apiClient } from '@/lib/api-client';
import type { ReactNode } from 'react';

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), upload: vi.fn(), delete: vi.fn(), patch: vi.fn() },
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useDocuments', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('should fetch documents for a collection', async () => {
    const mockData = { data: [{ id: '1', name: 'file.ts', status: 'indexed' }], total: 1, limit: 100, offset: 0 };
    vi.mocked(apiClient.get).mockResolvedValue(mockData);
    const { result } = renderHook(() => useDocuments('collection-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockData);
  });

  it('should upload a file by reading as text and posting JSON', async () => {
    const mockDoc = { id: '2', name: 'test.md', status: 'unprocessed' };
    vi.mocked(apiClient.post).mockResolvedValue(mockDoc);
    const { result } = renderHook(() => useUploadDocument('collection-1'), { wrapper });
    const file = new File(['# Hello'], 'test.md', { type: 'text/markdown' });
    result.current.mutate(file);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.post).toHaveBeenCalledWith(
      expect.stringContaining('/documents'),
      expect.objectContaining({ name: 'test.md', mimeType: 'text/markdown', content: '# Hello' }),
    );
  });
});

describe('useUpdateDocument', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('patches the document with the provided payload', async () => {
    const updated = { id: 'doc-1', name: 'new-name.ts', content: 'updated' };
    vi.mocked(apiClient.patch).mockResolvedValue(updated);

    const { result } = renderHook(() => useUpdateDocument('col-1'), { wrapper });
    result.current.mutate({ id: 'doc-1', payload: { name: 'new-name.ts' } });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.patch).toHaveBeenCalledWith(
      '/api/documents/doc-1',
      { name: 'new-name.ts' },
    );
    expect(result.current.data).toEqual(updated);
  });

  it('is idle before mutation is called', () => {
    const { result } = renderHook(() => useUpdateDocument('col-1'), { wrapper });
    expect(result.current.isIdle).toBe(true);
  });
});
