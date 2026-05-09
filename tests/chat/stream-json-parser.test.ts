import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseStreamJsonLine,
  type StreamJsonEvent,
} from '../../src/chat/stream-json-parser.js';

const FIXTURE_PATH = join(__dirname, '..', 'fixtures', 'claude-stream-json-tool-use.ndjson');

function loadFixture(): string[] {
  return readFileSync(FIXTURE_PATH, 'utf-8')
    .split('\n')
    .filter((l) => l.trim().length > 0);
}

describe('stream-json parser', () => {
  it('ignores system init events', () => {
    const events = parseStreamJsonLine(
      '{"type":"system","subtype":"init","session_id":"abc","tools":[]}',
    );
    expect(events).toEqual([]);
  });

  it('emits a text event for an assistant text content block', () => {
    const events = parseStreamJsonLine(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Hello world"}]}}',
    );
    expect(events).toEqual<StreamJsonEvent[]>([{ kind: 'text', text: 'Hello world' }]);
  });

  it('emits a tool_call event for a properly-namespaced tool_use block', () => {
    const events = parseStreamJsonLine(
      '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"mcp__context-brain__find_symbol","input":{"symbolName":"foo"}}]}}',
    );
    expect(events).toEqual<StreamJsonEvent[]>([
      { kind: 'tool_call', id: 'toolu_1', name: 'mcp__context-brain__find_symbol', input: { symbolName: 'foo' } },
    ]);
  });

  it('emits an error event for a tool_use OUTSIDE the mcp__context-brain__ namespace', () => {
    // Sandbox safety net: if Claude somehow calls a built-in despite the
    // allowlist, the parser refuses to surface the call as a real tool_call.
    const events = parseStreamJsonLine(
      '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_2","name":"Read","input":{"file":"/etc/passwd"}}]}}',
    );
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('error');
    if (events[0].kind === 'error') {
      expect(events[0].message).toMatch(/non-sandboxed tool/i);
      expect(events[0].message).toMatch(/Read/);
    }
  });

  it('emits a tool_result event with the string content', () => {
    const events = parseStreamJsonLine(
      '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_1","content":"some result","is_error":false}]}}',
    );
    expect(events).toEqual<StreamJsonEvent[]>([
      { kind: 'tool_result', id: 'toolu_1', content: 'some result', isError: false },
    ]);
  });

  it('preserves is_error=true on tool_result', () => {
    const events = parseStreamJsonLine(
      '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_3","content":"it broke","is_error":true}]}}',
    );
    expect(events).toEqual<StreamJsonEvent[]>([
      { kind: 'tool_result', id: 'toolu_3', content: 'it broke', isError: true },
    ]);
  });

  it('serializes a tool_result whose content is an array of blocks into a single string', () => {
    // Claude sometimes returns tool_result.content as an array of text blocks
    // rather than a plain string. Flatten to text for our SSE wire shape.
    const events = parseStreamJsonLine(
      '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_4","content":[{"type":"text","text":"line 1"},{"type":"text","text":"line 2"}]}]}}',
    );
    expect(events).toEqual<StreamJsonEvent[]>([
      { kind: 'tool_result', id: 'toolu_4', content: 'line 1\nline 2', isError: false },
    ]);
  });

  it('emits a final event for result subtype=success with usage', () => {
    const events = parseStreamJsonLine(
      '{"type":"result","subtype":"success","is_error":false,"result":"Final answer","usage":{"input_tokens":500,"output_tokens":42}}',
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual<StreamJsonEvent>({
      kind: 'final',
      text: 'Final answer',
      usage: { inputTokens: 500, outputTokens: 42 },
    });
  });

  it('emits an error event for result subtype=error_during_execution', () => {
    const events = parseStreamJsonLine(
      '{"type":"result","subtype":"error_during_execution","is_error":true,"result":"Something failed"}',
    );
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('error');
    if (events[0].kind === 'error') {
      expect(events[0].message).toMatch(/Something failed|error_during_execution/);
    }
  });

  it('splits a message with multiple content blocks into multiple events in order', () => {
    const events = parseStreamJsonLine(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Looking..."},{"type":"tool_use","id":"toolu_5","name":"mcp__context-brain__workspace_info","input":{}}]}}',
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({ kind: 'text', text: 'Looking...' });
    expect(events[1]).toEqual({ kind: 'tool_call', id: 'toolu_5', name: 'mcp__context-brain__workspace_info', input: {} });
  });

  it('returns an empty array for invalid JSON (no throw)', () => {
    expect(parseStreamJsonLine('not json at all')).toEqual([]);
    expect(parseStreamJsonLine('')).toEqual([]);
    expect(parseStreamJsonLine('   ')).toEqual([]);
  });

  it('returns an empty array for lines with unknown top-level type', () => {
    // Forward compat: future Claude CLI versions may introduce new event types.
    expect(parseStreamJsonLine('{"type":"something_new","payload":{}}')).toEqual([]);
  });

  it('processes a full fixture end-to-end in the expected order', () => {
    const lines = loadFixture();
    const all: StreamJsonEvent[] = [];
    for (const line of lines) {
      all.push(...parseStreamJsonLine(line));
    }

    // Expected sequence: text, tool_call, tool_result, text, final
    const kinds = all.map((e) => e.kind);
    expect(kinds).toEqual(['text', 'tool_call', 'tool_result', 'text', 'final']);

    const final = all[all.length - 1];
    if (final.kind !== 'final') throw new Error('expected final');
    expect(final.usage).toEqual({ inputTokens: 500, outputTokens: 42 });
  });
});
