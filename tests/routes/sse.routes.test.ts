import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../src/config.js', () => ({
  sseConfig: { heartbeatIntervalMs: 15_000, replayBufferSize: 10 },
  loadConfig: vi.fn().mockReturnValue({ INDEXES_DIR: '/tmp/indexes' }),
}));

const COLL_ID = '00000000-0000-0000-0000-000000000001';

describe('SSE route handler', () => {
  let mockReply: any;
  let mockRequest: any;
  let mockSubscriber: any;
  let messageHandler: ((channel: string, message: string) => void) | null;

  beforeEach(async () => {
    vi.clearAllMocks();
    messageHandler = null;
    // IDs are per-collection and persist across connections; reset between tests.
    const { resetReplayBuffers } = await import('../../src/routes/sse.routes.js');
    resetReplayBuffers();

    mockReply = {
      raw: { write: vi.fn(), end: vi.fn(), on: vi.fn() },
      hijack: vi.fn(),
      header: vi.fn().mockReturnThis(),
      status: vi.fn().mockReturnThis(),
      send: vi.fn(),
    };

    mockRequest = {
      query: { collectionId: COLL_ID },
      headers: {},
      raw: {
        on: vi.fn().mockImplementation((event: string, handler: () => void) => {
          if (event === 'close') {
            (mockRequest.raw as any)._closeHandler = handler;
          }
        }),
      },
    };

    mockSubscriber = {
      subscribe: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
      on: vi.fn().mockImplementation((event: string, handler: any) => {
        if (event === 'message') {
          messageHandler = handler;
        }
      }),
      removeListener: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('should set SSE headers', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    await handleSSE(mockRequest, mockReply, mockSubscriber);

    expect(mockReply.header).toHaveBeenCalledWith('Content-Type', 'text/event-stream');
    expect(mockReply.header).toHaveBeenCalledWith('Cache-Control', 'no-cache');
    expect(mockReply.header).toHaveBeenCalledWith('Connection', 'keep-alive');
  });

  it('should subscribe to both the indexing and chat PubSub channels', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    await handleSSE(mockRequest, mockReply, mockSubscriber);

    expect(mockSubscriber.subscribe).toHaveBeenCalledWith(
      `index:progress:${COLL_ID}`,
      `chat:events:${COLL_ID}`,
    );
  });

  it('should write SSE events when messages arrive', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    await handleSSE(mockRequest, mockReply, mockSubscriber);

    expect(messageHandler).not.toBeNull();
    const eventData = JSON.stringify({
      type: 'index:progress',
      collectionId: COLL_ID,
      filesProcessed: 5,
      totalFiles: 10,
    });

    messageHandler!(`index:progress:${COLL_ID}`, eventData);

    expect(mockReply.raw.write).toHaveBeenCalledWith(
      expect.stringContaining('event: index:progress'),
    );
    expect(mockReply.raw.write).toHaveBeenCalledWith(
      expect.stringContaining(`data: ${eventData}`),
    );
  });

  it('should include event ID in SSE events', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    await handleSSE(mockRequest, mockReply, mockSubscriber);

    const eventData = JSON.stringify({ type: 'index:started', collectionId: 'coll-1', totalFiles: 10 });
    messageHandler!(`index:progress:${COLL_ID}`, eventData);

    expect(mockReply.raw.write).toHaveBeenCalledWith(
      expect.stringContaining('id: 1'),
    );
  });

  it('should return 400 when collectionId is missing', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    mockRequest.query = {};
    await handleSSE(mockRequest, mockReply, mockSubscriber);

    expect(mockReply.status).toHaveBeenCalledWith(400);
  });

  describe('replay buffer', () => {
    afterEach(async () => {
      const { resetReplayBuffers } = await import('../../src/routes/sse.routes.js');
      resetReplayBuffers();
    });

    it('replays missed events when Last-Event-ID header is present', async () => {
      const { handleSSE } = await import('../../src/routes/sse.routes.js');

      // First connection — publish two events
      await handleSSE(mockRequest, mockReply, mockSubscriber);
      const event1 = JSON.stringify({ type: 'index:progress', filesProcessed: 1 });
      const event2 = JSON.stringify({ type: 'index:progress', filesProcessed: 2 });
      messageHandler!(`index:progress:${COLL_ID}`, event1);
      messageHandler!(`index:progress:${COLL_ID}`, event2);
      // event IDs 1 and 2 are now in the buffer

      // Second connection with Last-Event-ID: 1 (missed event 2)
      const reply2 = {
        raw: { write: vi.fn(), end: vi.fn(), on: vi.fn() },
        hijack: vi.fn(),
        header: vi.fn().mockReturnThis(),
        status: vi.fn().mockReturnThis(),
        send: vi.fn(),
      };
      const request2 = {
        ...mockRequest,
        headers: { 'last-event-id': '1' },
        raw: { on: vi.fn() },
      };
      const subscriber2 = {
        ...mockSubscriber,
        subscribe: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
        quit: vi.fn().mockResolvedValue(undefined),
      };

      await handleSSE(request2 as any, reply2 as any, subscriber2);

      // The replayed write must contain event 2 (id: 2) but not event 1 (id: 1)
      const writes = (reply2.raw.write as ReturnType<typeof vi.fn>).mock.calls.map(
        (c: unknown[]) => c[0] as string,
      );
      expect(writes.some((w) => w.includes('id: 2'))).toBe(true);
      expect(writes.some((w) => w.includes('id: 1'))).toBe(false);
    });

    it('assigns monotonically increasing IDs shared across connections', async () => {
      const { handleSSE } = await import('../../src/routes/sse.routes.js');

      await handleSSE(mockRequest, mockReply, mockSubscriber);
      const payload = JSON.stringify({ type: 'chat:chunk', content: 'hi' });
      messageHandler!(`chat:events:${COLL_ID}`, payload);
      messageHandler!(`chat:events:${COLL_ID}`, payload);
      messageHandler!(`chat:events:${COLL_ID}`, payload);

      const writes = (mockReply.raw.write as ReturnType<typeof vi.fn>).mock.calls.map(
        (c: unknown[]) => c[0] as string,
      );
      expect(writes[0]).toContain('id: 1');
      expect(writes[1]).toContain('id: 2');
      expect(writes[2]).toContain('id: 3');
    });

    it('does not replay when no Last-Event-ID header is present', async () => {
      const { handleSSE } = await import('../../src/routes/sse.routes.js');

      // Seed the buffer
      await handleSSE(mockRequest, mockReply, mockSubscriber);
      messageHandler!(`index:progress:${COLL_ID}`, JSON.stringify({ type: 'index:started' }));

      // New connection without Last-Event-ID — should receive no replay writes
      const reply2 = {
        raw: { write: vi.fn(), end: vi.fn(), on: vi.fn() },
        hijack: vi.fn(),
        header: vi.fn().mockReturnThis(),
        status: vi.fn().mockReturnThis(),
        send: vi.fn(),
      };
      const request2 = { ...mockRequest, headers: {}, raw: { on: vi.fn() } };
      const subscriber2 = {
        ...mockSubscriber,
        subscribe: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
        quit: vi.fn().mockResolvedValue(undefined),
      };

      await handleSSE(request2 as any, reply2 as any, subscriber2);

      // reply2 should have received no writes (no replay, no live events yet)
      expect(reply2.raw.write).not.toHaveBeenCalled();
    });

    it('evicts oldest entries when buffer exceeds replayBufferSize', async () => {
      const { handleSSE } = await import('../../src/routes/sse.routes.js');

      await handleSSE(mockRequest, mockReply, mockSubscriber);

      // replayBufferSize is mocked as 10; publish 11 events
      for (let i = 1; i <= 11; i++) {
        messageHandler!(
          `index:progress:${COLL_ID}`,
          JSON.stringify({ type: 'index:progress', i }),
        );
      }

      // Reconnect asking for everything since event 0
      const reply2 = {
        raw: { write: vi.fn(), end: vi.fn(), on: vi.fn() },
        hijack: vi.fn(),
        header: vi.fn().mockReturnThis(),
        status: vi.fn().mockReturnThis(),
        send: vi.fn(),
      };
      const request2 = {
        ...mockRequest,
        headers: { 'last-event-id': '0' },
        raw: { on: vi.fn() },
      };
      const subscriber2 = {
        ...mockSubscriber,
        subscribe: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
        quit: vi.fn().mockResolvedValue(undefined),
      };

      await handleSSE(request2 as any, reply2 as any, subscriber2);

      // Only the last 10 events (ids 2–11) should be replayed; id 1 was evicted
      const writes = (reply2.raw.write as ReturnType<typeof vi.fn>).mock.calls.map(
        (c: unknown[]) => c[0] as string,
      );
      expect(writes).toHaveLength(10);
      expect(writes[0]).toContain('id: 2');
      expect(writes[9]).toContain('id: 11');
    });
  });

  it('sanitizes eventType: types with newlines fall back to "message" in the event: field', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    await handleSSE(mockRequest, mockReply, mockSubscriber);

    // A payload with a newline-containing type — JSON.stringify encodes the \n
    // as \\n, so parsed.type has an actual newline which fails the regex.
    const maliciousPayload = JSON.stringify({
      type: 'chat:chunk\ninjected: evil',
      conversationId: 'c1',
      content: 'hello',
    });

    messageHandler!(`chat:events:${COLL_ID}`, maliciousPayload);

    const written = (mockReply.raw.write as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    // The event: field must be sanitized to 'message'
    expect(written).toContain('event: message\n');
    // The newline character must NOT appear in the event: line itself (it is JSON-escaped in data:)
    const eventLine = written.split('\n').find((l) => l.startsWith('event:'));
    expect(eventLine).toBe('event: message');
  });

  it('encodes multi-line data payload correctly', async () => {
    const { handleSSE } = await import('../../src/routes/sse.routes.js');

    await handleSSE(mockRequest, mockReply, mockSubscriber);

    // A payload with an embedded newline should have each line prefixed with 'data: '
    // so the SSE frame is not prematurely terminated.
    const multiLinePayload = '{"type":"chat:chunk","content":"line1\\nline2"}';
    // Note: the above is a JSON string where \\n is the literal two chars \n in the string.
    // Use a payload that actually contains a newline character in the raw string:
    const rawWithNewline = `{"type":"chat:chunk","first":"a"\n,"second":"b"}`;

    messageHandler!(`chat:events:${COLL_ID}`, rawWithNewline);

    const written = (mockReply.raw.write as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    // Both lines should be prefixed with data:
    expect(written).toContain('data: {"type":"chat:chunk","first":"a"');
    expect(written).toContain('data: ,"second":"b"}');
    // The frame must end with \n\n (not earlier)
    expect(written).toMatch(/\n\n$/);
  });
});
