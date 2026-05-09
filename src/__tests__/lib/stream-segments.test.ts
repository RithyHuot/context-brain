import { describe, it, expect } from 'vitest';
import {
  appendTextChunk,
  openToolCall,
  resolveToolCall,
  textOf,
} from '@/lib/stream-segments';
import type { StreamSegment } from '@/lib/types';

describe('stream-segments', () => {
  describe('appendTextChunk', () => {
    it('opens a new text segment on an empty array', () => {
      const result = appendTextChunk([], 'Hello');
      expect(result).toEqual<StreamSegment[]>([{ kind: 'text', content: 'Hello' }]);
    });

    it('extends the last text segment when it is consecutive', () => {
      const result = appendTextChunk([{ kind: 'text', content: 'Hel' }], 'lo');
      expect(result).toEqual<StreamSegment[]>([{ kind: 'text', content: 'Hello' }]);
    });

    it('opens a new text segment after a tool_call segment', () => {
      const segs: StreamSegment[] = [
        { kind: 'text', content: 'Looking.' },
        { kind: 'tool_call', id: 't1', name: 'mcp__context-brain__x', input: {}, status: 'pending' },
      ];
      const result = appendTextChunk(segs, 'Found.');
      expect(result).toHaveLength(3);
      expect(result[2]).toEqual({ kind: 'text', content: 'Found.' });
    });

    it('is a no-op for empty chunks', () => {
      const segs: StreamSegment[] = [{ kind: 'text', content: 'Hi' }];
      expect(appendTextChunk(segs, '')).toBe(segs);
    });

    it('returns a new array (immutable)', () => {
      const segs: StreamSegment[] = [{ kind: 'text', content: 'Hi' }];
      const result = appendTextChunk(segs, ' there');
      expect(result).not.toBe(segs);
    });
  });

  describe('openToolCall', () => {
    it('appends a pending tool_call segment', () => {
      const result = openToolCall([], { id: 't1', name: 'mcp__context-brain__find_symbol', input: { symbolName: 'x' } });
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        kind: 'tool_call',
        id: 't1',
        name: 'mcp__context-brain__find_symbol',
        input: { symbolName: 'x' },
        status: 'pending',
      });
    });
  });

  describe('resolveToolCall', () => {
    it('updates a matching pending segment to resolved with the result', () => {
      const segs: StreamSegment[] = [
        { kind: 'tool_call', id: 't1', name: 'x', input: {}, status: 'pending' },
      ];
      const result = resolveToolCall(segs, { id: 't1', content: 'ok', isError: false });
      expect(result[0]).toMatchObject({ status: 'resolved', result: 'ok' });
    });

    it('marks errored results appropriately', () => {
      const segs: StreamSegment[] = [
        { kind: 'tool_call', id: 't1', name: 'x', input: {}, status: 'pending' },
      ];
      const result = resolveToolCall(segs, { id: 't1', content: 'boom', isError: true });
      expect(result[0]).toMatchObject({ status: 'error', result: 'boom' });
    });

    it('returns the SAME array reference if no matching id (no re-render trigger)', () => {
      const segs: StreamSegment[] = [
        { kind: 'tool_call', id: 't1', name: 'x', input: {}, status: 'pending' },
      ];
      const result = resolveToolCall(segs, { id: 'unknown', content: 'ok', isError: false });
      expect(result).toBe(segs);
    });

    it('only updates the matching id, leaves others alone', () => {
      const segs: StreamSegment[] = [
        { kind: 'tool_call', id: 't1', name: 'x', input: {}, status: 'pending' },
        { kind: 'tool_call', id: 't2', name: 'y', input: {}, status: 'pending' },
      ];
      const result = resolveToolCall(segs, { id: 't2', content: 'done', isError: false });
      expect((result[0] as { status: string }).status).toBe('pending');
      expect((result[1] as { status: string }).status).toBe('resolved');
    });
  });

  describe('textOf', () => {
    it('concatenates only text segments, preserving order', () => {
      const segs: StreamSegment[] = [
        { kind: 'text', content: 'A' },
        { kind: 'tool_call', id: 't1', name: 'x', input: {}, status: 'pending' },
        { kind: 'text', content: 'B' },
      ];
      expect(textOf(segs)).toBe('AB');
    });

    it('returns empty string on empty input', () => {
      expect(textOf([])).toBe('');
    });
  });
});
