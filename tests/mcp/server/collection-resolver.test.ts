import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveCollection } from '../../../src/mcp/server/collection-resolver.js';

const COLLECTION = '11111111-1111-1111-1111-111111111111';
const API_URL = 'http://localhost:41355';

function mockFetchResponse(body: unknown, init: ResponseInit = { status: 200 }): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
}

describe('resolveCollection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns sourcePath when the API responds 200', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockFetchResponse({
        id: COLLECTION,
        name: 'backend repo',
        sourcePath: '/Users/me/src/backend',
        embeddingModel: 'nomic-embed-text-v2-moe',
      }),
    );

    const result = await resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL });

    expect(result.sourcePath).toBe('/Users/me/src/backend');
    expect(result.name).toBe('backend repo');
    expect(spy).toHaveBeenCalledWith(
      `${API_URL}/api/collections/${COLLECTION}`,
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('strips a trailing slash from apiUrl so URL construction is stable', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockFetchResponse({ id: COLLECTION, name: 'x', sourcePath: '/tmp' }),
    );

    await resolveCollection({ collectionId: COLLECTION, apiUrl: `${API_URL}/` });

    expect(spy).toHaveBeenCalledWith(
      `${API_URL}/api/collections/${COLLECTION}`,
      expect.anything(),
    );
  });

  it('throws a helpful error when the API returns 404', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));

    await expect(
      resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL }),
    ).rejects.toThrow(/Collection .* not found/);
  });

  it('throws when the collection exists but has no sourcePath', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockFetchResponse({ id: COLLECTION, name: 'x', sourcePath: null }),
    );

    await expect(
      resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL }),
    ).rejects.toThrow(/has no sourcePath/);
  });

  it('throws with a clear message on a non-2xx, non-404 response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 500 }));

    await expect(
      resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL }),
    ).rejects.toThrow(/HTTP 500/);
  });

  it('surfaces network errors with an actionable hint', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));

    await expect(
      resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL }),
    ).rejects.toThrow(/Check CB_API_URL and that the server is running/);
  });

  it('translates timeout into a clear message', async () => {
    const timeoutError = new DOMException('The operation was aborted.', 'TimeoutError');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(timeoutError);

    await expect(
      resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL, timeoutMs: 100 }),
    ).rejects.toThrow(/timed out after 100ms/);
  });

  it('throws on a malformed JSON response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('not-json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

    await expect(
      resolveCollection({ collectionId: COLLECTION, apiUrl: API_URL }),
    ).rejects.toThrow(/non-JSON response/);
  });
});
