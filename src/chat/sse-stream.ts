import type {
  SSEEventType,
  ChatChunkEvent,
  ChatSourcesEvent,
  ChatDoneEvent,
  ChatErrorEvent,
} from './types.js';

/**
 * Format a Server-Sent Event string.
 *
 * SSE spec: https://html.spec.whatwg.org/multipage/server-sent-events.html
 *
 * @param event - Event type (e.g., 'chat:chunk')
 * @param data - Payload (will be JSON.stringify'd)
 * @param id - Optional event ID
 * @returns Formatted SSE string ending with double newline
 */
export function formatSSEEvent(
  event: SSEEventType | string,
  data: unknown,
  id?: string,
): string {
  const parts: string[] = [];
  if (id) parts.push(`id: ${id}`);
  parts.push(`event: ${event}`);
  parts.push(`data: ${JSON.stringify(data)}`);
  return parts.join('\n') + '\n\n';
}

/**
 * Create HTTP headers for an SSE response.
 */
export function createSSEHeaders(): Record<string, string> {
  return {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no', // Prevent nginx buffering
  };
}

/**
 * Start a periodic SSE heartbeat.
 *
 * Writes a comment line (`: heartbeat\n\n`) immediately (to flush response
 * headers and signal the connection is live) and then on an interval. The
 * initial flush matters when the server does slow work before its first
 * real event (retrieval, LLM thinking), and the interval prevents idle
 * cutoffs in dev proxies / reverse proxies between chat:chunk events when
 * a provider like Claude MCP goes quiet for tens of seconds between tool
 * calls. Without this, long Claude turns arrive at the client only as a
 * single buffered flush at end-of-stream — or not at all if the intermediary
 * drops the socket first.
 *
 * Comment lines are ignored by `EventSource` parsers and by our own SSE
 * parser in `useChatStream` / `useAnswerStream` (they don't match the
 * `event:` / `data:` prefixes, so no dispatch fires).
 *
 * Returns a cleanup function — call it before ending the response.
 */
export function startSseHeartbeat(
  writeFn: (data: string) => void,
  intervalMs = 15_000,
): () => void {
  const writeHeartbeat = () => {
    try {
      writeFn(': heartbeat\n\n');
    } catch {
      // Socket closed while we were writing — the caller's finally will clean up.
    }
  };
  writeHeartbeat();
  const timer = setInterval(writeHeartbeat, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * SSEWriter wraps a raw write function and provides typed methods
 * for each chat SSE event type.
 *
 * Usage in a Fastify route handler:
 * ```
 * reply.raw.writeHead(200, createSSEHeaders());
 * const writer = new SSEWriter((data) => reply.raw.write(data));
 * writer.sendChunk(conversationId, 'hello');
 * writer.sendDone(conversationId, 512);
 * reply.raw.end();
 * ```
 */
export class SSEWriter {
  private writeFn: (data: string) => void;
  private eventId = 0;

  constructor(writeFn: (data: string) => void) {
    this.writeFn = writeFn;
  }

  private nextId(): string {
    return String(++this.eventId);
  }

  /** Emit a chat:chunk event with a content fragment. */
  sendChunk(conversationId: string, content: string): void {
    const payload: ChatChunkEvent = { conversationId, content };
    this.writeFn(formatSSEEvent('chat:chunk', payload, this.nextId()));
  }

  /** Emit a chat:sources event listing which chunks were used. */
  sendSources(
    conversationId: string,
    chunks: ChatSourcesEvent['chunks'],
  ): void {
    const payload: ChatSourcesEvent = { conversationId, chunks };
    this.writeFn(formatSSEEvent('chat:sources', payload, this.nextId()));
  }

  /** Emit a chat:done event signaling successful completion. */
  sendDone(conversationId: string, totalTokens: number): void {
    const payload: ChatDoneEvent = { conversationId, totalTokens };
    this.writeFn(formatSSEEvent('chat:done', payload, this.nextId()));
  }

  /** Emit a chat:error event when the LLM call fails. */
  sendError(conversationId: string, error: string, code?: string): void {
    const payload: ChatErrorEvent = { conversationId, error, code };
    this.writeFn(formatSSEEvent('chat:error', payload, this.nextId()));
  }
}
