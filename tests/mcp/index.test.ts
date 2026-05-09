import { describe, it, expect } from 'vitest';
import {
  McpPool,
  WaitQueue,
  PoolSlot,
  mcpPoolHealthRoute,
  validatePath,
  PathValidationError,
  TOOL_NAMES,
} from '../../src/mcp/index.js';

describe('MCP module exports', () => {
  it('should export McpPool class', () => {
    expect(McpPool).toBeDefined();
    expect(typeof McpPool).toBe('function');
  });

  it('should export WaitQueue class', () => {
    expect(WaitQueue).toBeDefined();
  });

  it('should export PoolSlot class', () => {
    expect(PoolSlot).toBeDefined();
  });

  it('should export mcpPoolHealthRoute', () => {
    expect(mcpPoolHealthRoute).toBeDefined();
    expect(typeof mcpPoolHealthRoute).toBe('function');
  });

  it('should export validatePath', () => {
    expect(validatePath).toBeDefined();
    expect(typeof validatePath).toBe('function');
  });

  it('should export PathValidationError', () => {
    expect(PathValidationError).toBeDefined();
  });

  it('should export TOOL_NAMES', () => {
    expect(TOOL_NAMES).toHaveLength(8);
  });
});
