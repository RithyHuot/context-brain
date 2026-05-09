/**
 * Resolve a Context Brain collection by ID against the running API server.
 *
 * Used by the standalone `mcp-worker.js` entry point (the one external
 * developers wire into `~/.claude/settings.json`) so the worker can learn
 * a collection's `sourcePath` at `initialize` time without the client
 * having to know anything about filesystem layout.
 *
 * Why this lives here and not in `src/lib/api-client.ts`: the frontend
 * api-client assumes same-origin Next.js rewrites; the MCP worker is a
 * bare Node child process spawned by Claude Code, so it needs an
 * absolute URL and no cookies. Keeping the two fetchers separate avoids
 * import-time coupling that would drag the frontend client into the
 * worker bundle.
 */

export interface ResolveCollectionInput {
  collectionId: string;
  /** Base URL of the Context Brain API, e.g. `http://localhost:41355`. */
  apiUrl: string;
  /** Request timeout in ms. Defaults to 5 seconds. */
  timeoutMs?: number;
}

export interface ResolvedCollection {
  sourcePath: string;
  name: string;
  embeddingModel: string;
}

const DEFAULT_TIMEOUT_MS = 5_000;

export async function resolveCollection(
  input: ResolveCollectionInput,
): Promise<ResolvedCollection> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseUrl = input.apiUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/api/collections/${encodeURIComponent(input.collectionId)}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error(
        `Failed to resolve collection ${input.collectionId}: request to ${baseUrl} timed out after ${timeoutMs}ms. Is the Context Brain API running?`,
      );
    }
    throw new Error(
      `Failed to reach Context Brain API at ${baseUrl} (${cause}). Check CB_API_URL and that the server is running.`,
    );
  }

  if (response.status === 404) {
    throw new Error(
      `Collection ${input.collectionId} not found at ${baseUrl}. Use GET /api/collections to list available IDs.`,
    );
  }

  if (!response.ok) {
    throw new Error(
      `Context Brain API returned HTTP ${response.status} for collection ${input.collectionId}.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    throw new Error(`Context Brain API returned non-JSON response: ${cause}`);
  }

  const record = body as { sourcePath?: unknown; name?: unknown; embeddingModel?: unknown };
  if (typeof record.sourcePath !== 'string' || !record.sourcePath) {
    throw new Error(
      `Collection ${input.collectionId} has no sourcePath set — the MCP worker can't scope its tools to a workspace. Update the collection with a sourcePath first.`,
    );
  }

  return {
    sourcePath: record.sourcePath,
    name: typeof record.name === 'string' ? record.name : input.collectionId,
    embeddingModel: typeof record.embeddingModel === 'string' ? record.embeddingModel : '',
  };
}
