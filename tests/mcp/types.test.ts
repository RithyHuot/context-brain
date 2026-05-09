import { describe, it, expect } from 'vitest';
import type {
  JsonRpcRequest,
  JsonRpcResponse,
  JsonRpcNotification,
  McpToolCallParams,
  McpToolCallResult,
  McpInitializeParams,
  McpInitializeResult,
  PoolSlotState,
  CodeChunk,
  SymbolLocation,
  ExpandedNode,
  DefinitionResult,
  ImportEdge,
  DependencyResult,
} from '../../src/mcp/types.js';

describe('MCP Types', () => {
  it('should allow constructing a JsonRpcRequest', () => {
    const req: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { repoPath: '/workspace/test' },
    };
    expect(req.jsonrpc).toBe('2.0');
    expect(req.id).toBe(1);
    expect(req.method).toBe('initialize');
  });

  it('should allow constructing a JsonRpcResponse', () => {
    const res: JsonRpcResponse = {
      jsonrpc: '2.0',
      id: 1,
      result: { repoPath: '/workspace/test' },
    };
    expect(res.result).toBeDefined();
    expect(res.error).toBeUndefined();
  });

  it('should allow constructing a JsonRpcError response', () => {
    const res: JsonRpcResponse = {
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32000, message: 'Workspace path not found' },
    };
    expect(res.error?.code).toBe(-32000);
  });

  it('should allow constructing a JsonRpcNotification (no id)', () => {
    const notif: JsonRpcNotification = {
      jsonrpc: '2.0',
      method: 'reset',
      params: {},
    };
    expect(notif.jsonrpc).toBe('2.0');
    expect((notif as any).id).toBeUndefined();
  });

  it('should define all PoolSlotState values', () => {
    const states: PoolSlotState[] = ['available', 'busy', 'dead', 'respawning'];
    expect(states).toHaveLength(4);
  });

  it('should define CodeChunk shape', () => {
    const chunk: CodeChunk = {
      filepath: '/workspace/src/index.ts',
      text: 'function hello() {}',
      startLine: 1,
      endLine: 1,
    };
    expect(chunk.filepath).toBeTruthy();
  });

  it('should define SymbolLocation shape', () => {
    const loc: SymbolLocation = { path: '/workspace/src/auth.ts', line: 42, column: 0 };
    expect(loc.line).toBe(42);
  });

  it('should define DefinitionResult shape', () => {
    const def: DefinitionResult = {
      found: true,
      symbol: 'handleAuth',
      type: 'function_declaration',
      startLine: 10,
      endLine: 25,
      text: 'function handleAuth() { ... }',
    };
    expect(def.found).toBe(true);
  });

  it('should define DependencyResult shape', () => {
    const dep: DependencyResult = {
      root: '/workspace/src/index.ts',
      depth: 2,
      direction: 'outbound',
      edges: [
        { source: '/workspace/src/index.ts', target: '/workspace/src/auth.ts', importNames: ['handleAuth'], depth: 1 },
      ],
    };
    expect(dep.edges).toHaveLength(1);
  });
});
