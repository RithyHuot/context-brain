import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiClient, ApiClientError } from '@/lib/api-client';

describe('apiClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('should make a GET request and return JSON', async () => {
    const mockData = { data: [{ id: '1', name: 'Test' }], total: 1, limit: 100, offset: 0 };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(mockData), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await apiClient.get('/api/collections');
    expect(result).toEqual(mockData);
    expect(fetch).toHaveBeenCalledWith('/api/collections', expect.objectContaining({ method: 'GET' }));
  });

  it('should make a POST request with JSON body', async () => {
    const payload = { name: 'My Collection' };
    const mockResponse = { id: '1', name: 'My Collection' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(mockResponse), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await apiClient.post('/api/collections', payload);
    expect(result).toEqual(mockResponse);
    expect(fetch).toHaveBeenCalledWith(
      '/api/collections',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    );
  });

  it('should throw ApiClientError on non-2xx response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Collection not found' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(apiClient.get('/api/collections/missing')).rejects.toThrow(ApiClientError);
    await expect(apiClient.get('/api/collections/missing')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Collection not found',
    });
  });

  it('should return null for 204 No Content', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 204 }),
    );

    const result = await apiClient.delete('/api/collections/1');
    expect(result).toBeNull();
  });

  it('should send multipart FormData for file upload', async () => {
    const mockResponse = { id: '1', name: 'test.md', status: 'unprocessed' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(mockResponse), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const formData = new FormData();
    formData.append('file', new File(['# Test'], 'test.md', { type: 'text/markdown' }));

    const result = await apiClient.upload('/api/collections/1/documents', formData);
    expect(result).toEqual(mockResponse);
  });
});
