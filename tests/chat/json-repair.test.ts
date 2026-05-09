import { describe, it, expect } from 'vitest';
import { repairJson } from '../../src/chat/json-repair.js';

describe('json-repair', () => {
  it('passes valid JSON through unchanged', () => {
    const valid = '{"key": "value", "num": 42}';
    expect(repairJson(valid)).toBe(valid);
  });

  it('parses already valid JSON arrays', () => {
    const valid = '[1, 2, 3]';
    expect(repairJson(valid)).toBe(valid);
  });

  it('removes trailing commas in objects', () => {
    const input = '{"key": "value", "num": 42,}';
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
    expect(JSON.parse(result)).toEqual({ key: 'value', num: 42 });
  });

  it('removes trailing commas in arrays', () => {
    const input = '[1, 2, 3,]';
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
    expect(JSON.parse(result)).toEqual([1, 2, 3]);
  });

  it('adds missing closing brace', () => {
    const input = '{"key": "value"';
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
  });

  it('adds missing closing bracket', () => {
    const input = '[1, 2, 3';
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
  });

  it('extracts JSON from markdown code blocks', () => {
    const input = '```json\n{"key": "value"}\n```';
    const result = repairJson(input);
    expect(JSON.parse(result)).toEqual({ key: 'value' });
  });

  it('handles single quotes by converting to double quotes', () => {
    const input = "{'key': 'value'}";
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
    expect(JSON.parse(result)).toEqual({ key: 'value' });
  });

  it('returns original string if repair fails', () => {
    const input = 'this is not json at all and cannot be repaired';
    const result = repairJson(input);
    expect(result).toBe(input);
  });

  it('handles nested objects with trailing commas', () => {
    const input = '{"outer": {"inner": true,},}';
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
    expect(JSON.parse(result)).toEqual({ outer: { inner: true } });
  });

  it('strips JavaScript-style comments', () => {
    const input = '{\n  // this is a comment\n  "key": "value"\n}';
    const result = repairJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
    expect(JSON.parse(result)).toEqual({ key: 'value' });
  });
});
