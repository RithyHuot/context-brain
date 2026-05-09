import { describe, it, expect } from 'vitest';
import { createToolRegistry, TOOL_NAMES } from '../../../src/mcp/tools/registry.js';

describe('Tool Registry', () => {
  it('should create a registry with all 8 tool names', () => {
    const registry = createToolRegistry('/workspace/test', null);
    expect(TOOL_NAMES).toEqual([
      'find_symbol',
      'chunk_file',
      'expand_graph',
      'go_to_definition',
      'find_references',
      'get_dependencies',
      'map_reduce_context',
      'workspace_info',
    ]);
  });

  it('should return a handler for each registered tool', () => {
    const registry = createToolRegistry('/workspace/test', null);
    for (const name of TOOL_NAMES) {
      expect(registry.get(name)).toBeTypeOf('function');
    }
  });

  it('should return undefined for unknown tool', () => {
    const registry = createToolRegistry('/workspace/test', null);
    expect(registry.get('nonexistent_tool')).toBeUndefined();
  });

  it('should have correct size', () => {
    const registry = createToolRegistry('/workspace/test', null);
    expect(registry.size).toBe(8);
  });
});
