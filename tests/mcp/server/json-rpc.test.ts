import { describe, it, expect } from 'vitest';
import {
  parseJsonRpcMessage,
  serializeRequest,
  serializeResponse,
  serializeNotification,
  serializeError,
} from '../../../src/mcp/server/json-rpc.js';

describe('JSON-RPC', () => {
  describe('parseJsonRpcMessage', () => {
    it('should parse a valid request', () => {
      const raw = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace"}}';
      const msg = parseJsonRpcMessage(raw);
      expect(msg).toEqual({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { repoPath: '/workspace' },
      });
    });

    it('should parse a notification (no id)', () => {
      const raw = '{"jsonrpc":"2.0","method":"reset","params":{}}';
      const msg = parseJsonRpcMessage(raw);
      expect(msg).toEqual({ jsonrpc: '2.0', method: 'reset', params: {} });
      expect((msg as any).id).toBeUndefined();
    });

    it('should parse a response with result', () => {
      const raw = '{"jsonrpc":"2.0","id":1,"result":{"repoPath":"/workspace"}}';
      const msg = parseJsonRpcMessage(raw);
      expect(msg).toHaveProperty('result');
    });

    it('should parse a response with error', () => {
      const raw = '{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"fail"}}';
      const msg = parseJsonRpcMessage(raw);
      expect(msg).toHaveProperty('error');
    });

    it('should throw on invalid JSON', () => {
      expect(() => parseJsonRpcMessage('not json')).toThrow();
    });

    it('should throw on missing jsonrpc field', () => {
      expect(() => parseJsonRpcMessage('{"id":1,"method":"test"}')).toThrow(/jsonrpc/);
    });

    it('should throw on wrong jsonrpc version', () => {
      expect(() => parseJsonRpcMessage('{"jsonrpc":"1.0","id":1,"method":"test"}')).toThrow(/2\.0/);
    });

    it('should handle multiple messages separated by newlines', () => {
      const lines = [
        '{"jsonrpc":"2.0","id":1,"method":"a","params":{}}',
        '{"jsonrpc":"2.0","id":2,"method":"b","params":{}}',
      ];
      const messages = lines.map(parseJsonRpcMessage);
      expect(messages).toHaveLength(2);
      expect((messages[0] as any).method).toBe('a');
      expect((messages[1] as any).method).toBe('b');
    });
  });

  describe('serializeRequest', () => {
    it('should produce valid JSON-RPC request string', () => {
      const str = serializeRequest(1, 'initialize', { repoPath: '/workspace' });
      const parsed = JSON.parse(str);
      expect(parsed).toEqual({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { repoPath: '/workspace' },
      });
    });

    it('should omit params if undefined', () => {
      const str = serializeRequest(1, 'test');
      const parsed = JSON.parse(str);
      expect(parsed.params).toBeUndefined();
    });
  });

  describe('serializeResponse', () => {
    it('should produce valid JSON-RPC response', () => {
      const str = serializeResponse(1, { repoPath: '/workspace' });
      const parsed = JSON.parse(str);
      expect(parsed).toEqual({
        jsonrpc: '2.0',
        id: 1,
        result: { repoPath: '/workspace' },
      });
    });
  });

  describe('serializeError', () => {
    it('should produce valid JSON-RPC error response', () => {
      const str = serializeError(1, -32000, 'Something failed');
      const parsed = JSON.parse(str);
      expect(parsed).toEqual({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32000, message: 'Something failed' },
      });
    });
  });

  describe('serializeNotification', () => {
    it('should produce valid JSON-RPC notification (no id)', () => {
      const str = serializeNotification('reset', {});
      const parsed = JSON.parse(str);
      expect(parsed).toEqual({ jsonrpc: '2.0', method: 'reset', params: {} });
      expect(parsed.id).toBeUndefined();
    });
  });
});
