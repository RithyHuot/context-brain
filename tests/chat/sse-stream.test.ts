import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  formatSSEEvent,
  createSSEHeaders,
  SSEWriter,
  startSseHeartbeat,
} from '../../src/chat/sse-stream.js';

describe('sse-stream', () => {
  describe('formatSSEEvent', () => {
    it('formats a basic SSE event', () => {
      const result = formatSSEEvent('chat:chunk', { content: 'hello' }, '1');
      expect(result).toBe(
        'id: 1\nevent: chat:chunk\ndata: {"content":"hello"}\n\n',
      );
    });

    it('formats event without id', () => {
      const result = formatSSEEvent('chat:done', { totalTokens: 512 });
      expect(result).toBe(
        'event: chat:done\ndata: {"totalTokens":512}\n\n',
      );
    });

    it('handles string data', () => {
      const result = formatSSEEvent('chat:chunk', 'raw text');
      expect(result).toBe('event: chat:chunk\ndata: "raw text"\n\n');
    });
  });

  describe('createSSEHeaders', () => {
    it('returns correct headers', () => {
      const headers = createSSEHeaders();
      expect(headers['Content-Type']).toBe('text/event-stream');
      expect(headers['Cache-Control']).toBe('no-cache');
      expect(headers['Connection']).toBe('keep-alive');
      expect(headers['X-Accel-Buffering']).toBe('no');
    });
  });

  describe('SSEWriter', () => {
    it('writes formatted SSE events', () => {
      const writeFn = vi.fn();
      const writer = new SSEWriter(writeFn);

      writer.sendChunk('conv-1', 'hello world');

      expect(writeFn).toHaveBeenCalledTimes(1);
      const written = writeFn.mock.calls[0][0] as string;
      expect(written).toContain('event: chat:chunk');
      expect(written).toContain('"conversationId":"conv-1"');
      expect(written).toContain('"content":"hello world"');
    });

    it('sends sources event', () => {
      const writeFn = vi.fn();
      const writer = new SSEWriter(writeFn);

      writer.sendSources('conv-1', [
        { documentId: 'd1', name: 'auth.ts', score: 0.92, used: true },
      ]);

      const written = writeFn.mock.calls[0][0] as string;
      expect(written).toContain('event: chat:sources');
      expect(written).toContain('auth.ts');
    });

    it('sends done event', () => {
      const writeFn = vi.fn();
      const writer = new SSEWriter(writeFn);

      writer.sendDone('conv-1', 512);

      const written = writeFn.mock.calls[0][0] as string;
      expect(written).toContain('event: chat:done');
      expect(written).toContain('"totalTokens":512');
    });

    it('sends error event', () => {
      const writeFn = vi.fn();
      const writer = new SSEWriter(writeFn);

      writer.sendError('conv-1', 'Something went wrong', 'INTERNAL_ERROR');

      const written = writeFn.mock.calls[0][0] as string;
      expect(written).toContain('event: chat:error');
      expect(written).toContain('Something went wrong');
      expect(written).toContain('INTERNAL_ERROR');
    });

    it('increments event IDs', () => {
      const writeFn = vi.fn();
      const writer = new SSEWriter(writeFn);

      writer.sendChunk('conv-1', 'first');
      writer.sendChunk('conv-1', 'second');

      const first = writeFn.mock.calls[0][0] as string;
      const second = writeFn.mock.calls[1][0] as string;
      expect(first).toContain('id: 1');
      expect(second).toContain('id: 2');
    });
  });

  describe('startSseHeartbeat', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('writes an initial heartbeat immediately so response headers flush', () => {
      const writeFn = vi.fn();
      const stop = startSseHeartbeat(writeFn, 15_000);
      expect(writeFn).toHaveBeenCalledTimes(1);
      expect(writeFn.mock.calls[0][0]).toBe(': heartbeat\n\n');
      stop();
    });

    it('writes a heartbeat on every interval tick', () => {
      const writeFn = vi.fn();
      const stop = startSseHeartbeat(writeFn, 10_000);
      expect(writeFn).toHaveBeenCalledTimes(1); // initial

      vi.advanceTimersByTime(10_000);
      expect(writeFn).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(10_000);
      expect(writeFn).toHaveBeenCalledTimes(3);

      stop();
    });

    it('cleanup stops further heartbeats', () => {
      const writeFn = vi.fn();
      const stop = startSseHeartbeat(writeFn, 10_000);
      expect(writeFn).toHaveBeenCalledTimes(1);

      stop();
      vi.advanceTimersByTime(60_000);
      expect(writeFn).toHaveBeenCalledTimes(1);
    });

    it('swallows write errors so a late tick on a closed socket does not crash', () => {
      const writeFn = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => {
        throw new Error('socket closed');
      });
      const stop = startSseHeartbeat(writeFn, 10_000);
      expect(() => vi.advanceTimersByTime(10_000)).not.toThrow();
      stop();
    });

    it('emits a comment line that is safe against our client SSE parser', () => {
      // Our parser in useChatStream / useAnswerStream only dispatches when
      // a blank line follows non-empty `event:` + `data:` lines. A bare
      // `: heartbeat` followed by a blank line matches neither prefix, so no
      // spurious event fires.
      const writeFn = vi.fn();
      const stop = startSseHeartbeat(writeFn, 15_000);
      const hb = writeFn.mock.calls[0][0] as string;
      expect(hb.startsWith(':')).toBe(true);
      expect(hb.includes('event:')).toBe(false);
      expect(hb.includes('data:')).toBe(false);
      expect(hb.endsWith('\n\n')).toBe(true);
      stop();
    });
  });
});
