import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { McpWorkerHandler } from '../../../src/mcp/server/mcp-worker.js';

// Intercept fetch so tests that exercise the collectionId → API path
// don't need a live server.
const fetchSpy = vi.fn();
vi.stubGlobal('fetch', fetchSpy);

describe('McpWorkerHandler', () => {
  let handler: McpWorkerHandler;
  let output: string[];

  beforeEach(() => {
    output = [];
    fetchSpy.mockReset();
    handler = new McpWorkerHandler({
      write: (msg: string) => output.push(msg),
    });
  });

  it('should respond to initialize with workspace info', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace/test","grammarsDir":"/tmp/grammars"}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.jsonrpc).toBe('2.0');
    expect(response.id).toBe(1);
    expect(response.result.repoPath).toBe('/workspace/test');
  });

  it('should respond to initialize with error for missing repoPath', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"grammarsDir":"/tmp/grammars"}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeDefined();
    expect(response.error.code).toBe(-32000);
  });

  it('falls back to default grammarsDir when neither params nor env set it', async () => {
    // Previously this errored. Now grammarsDir has a precedence chain:
    //   params.grammarsDir > process.env.GRAMMARS_DIR > ~/.context-brain/grammars
    // so initialize succeeds even with only repoPath.
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace/test"}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeUndefined();
    expect(response.result.repoPath).toBe('/workspace/test');
    expect(response.result.grammarsDir).toMatch(/\.context-brain\/grammars$/);
  });

  it('should handle reset notification silently (no response)', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace/test","grammarsDir":"/tmp/grammars"}}'
    );
    output.length = 0;

    await handler.handleMessage(
      '{"jsonrpc":"2.0","method":"reset","params":{}}'
    );

    expect(output).toHaveLength(0);
  });

  it('should clear workspace state on reset', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace/test","grammarsDir":"/tmp/grammars"}}'
    );
    output.length = 0;

    await handler.handleMessage(
      '{"jsonrpc":"2.0","method":"reset","params":{}}'
    );

    expect(handler.workspacePath).toBeNull();
  });

  it('should rebind to a new workspace on re-initialize after reset', async () => {
    // Cross-collection isolation contract: a single pool slot reused across
    // collections must fully rebind to the new workspace and never leak the
    // previous one's repoPath. If this breaks, per-collection isolation in
    // the HTTP gateway is compromised.
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspaces/repo-a","grammarsDir":"/tmp/grammars"}}'
    );
    expect(handler.workspacePath).toBe('/workspaces/repo-a');
    output.length = 0;

    await handler.handleMessage('{"jsonrpc":"2.0","method":"reset","params":{}}');
    expect(handler.workspacePath).toBeNull();

    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"repoPath":"/workspaces/repo-b","grammarsDir":"/tmp/grammars"}}'
    );
    expect(handler.workspacePath).toBe('/workspaces/repo-b');

    // Tool calls after rebind must hit the new workspace. If a stale tool
    // registry from repo-a lingered, it would have captured repo-a's path.
    output.length = 0;
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"workspace_info","arguments":{}}}'
    );
    const response = JSON.parse(output[0]);
    expect(response.result).toBeDefined();
    const resultText = JSON.parse(response.result.content[0].text);
    expect(resultText.repoPath).toBe('/workspaces/repo-b');
  });

  it('should respond to tools/call with workspace_info', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace/test","grammarsDir":"/tmp/grammars"}}'
    );
    output.length = 0;

    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"workspace_info","arguments":{}}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.result).toBeDefined();
    expect(response.result.content).toBeInstanceOf(Array);
  });

  it('should return error for tools/call before initialize', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"workspace_info","arguments":{}}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeDefined();
    expect(response.error.message).toMatch(/not initialized/i);
  });

  it('should return error for unknown tool', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/workspace/test","grammarsDir":"/tmp/grammars"}}'
    );
    output.length = 0;

    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"nonexistent_tool","arguments":{}}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeDefined();
    expect(response.error.message).toMatch(/unknown tool/i);
  });

  it('returns tool *execution* failure as isError:true result, not a JSON-RPC error', async () => {
    // Bind the worker to a real workspace so we can trigger a genuine tool
    // throw (chunk_file → ENOENT) end-to-end. The MCP spec distinguishes
    // protocol errors (uninitialized, unknown tool — JSON-RPC error) from
    // tool execution failures (returned as isError:true), so the model
    // can see the message and retry rather than treating it as transport
    // failure.
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/tmp","grammarsDir":"/tmp/grammars"}}'
    );
    output.length = 0;

    await handler.handleMessage(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'chunk_file', arguments: { path: 'definitely-not-here-xyz.ts' } },
      }),
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeUndefined();
    expect(response.result).toBeDefined();
    expect(response.result.isError).toBe(true);
    expect(response.result.content[0].type).toBe('text');
    expect(response.result.content[0].text).toMatch(/Cannot read file/i);
  });

  it('should return error for unknown method', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":99,"method":"unknown_method","params":{}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeDefined();
    expect(response.error.code).toBe(-32601);
  });

  it('should handle malformed JSON gracefully', async () => {
    await handler.handleMessage('not valid json');

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeDefined();
    expect(response.error.code).toBe(-32700);
  });

  it('should return -32600 Invalid Request for id: null (not a notification)', async () => {
    await handler.handleMessage(
      '{"jsonrpc":"2.0","id":null,"method":"initialize","params":{"repoPath":"/workspace/test","grammarsDir":"/tmp/grammars"}}'
    );

    expect(output).toHaveLength(1);
    const response = JSON.parse(output[0]);
    expect(response.error).toBeDefined();
    expect(response.error.code).toBe(-32600);
    expect(response.id).toBeNull();
  });

  describe('collection-aware initialize (external MCP clients)', () => {
    const originalEnv = process.env;
    beforeEach(() => {
      process.env = { ...originalEnv };
      delete process.env.CB_COLLECTION_ID;
      delete process.env.CB_API_URL;
      delete process.env.CB_WORKSPACE_ROOT;
      delete process.env.GRAMMARS_DIR;
    });
    afterEach(() => {
      process.env = originalEnv;
    });

    it('resolves sourcePath via API when params.collectionId + params.apiUrl are set', async () => {
      fetchSpy.mockResolvedValue(
        new Response(
          JSON.stringify({ id: 'col-1', name: 'repo-a', sourcePath: '/workspaces/repo-a' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"collectionId":"col-1","apiUrl":"http://localhost:41355","grammarsDir":"/tmp/grammars"}}',
      );

      expect(fetchSpy).toHaveBeenCalledWith(
        'http://localhost:41355/api/collections/col-1',
        expect.objectContaining({ method: 'GET' }),
      );
      const response = JSON.parse(output[0]);
      expect(response.result.repoPath).toBe('/workspaces/repo-a');
      expect(response.result.collectionId).toBe('col-1');
      expect(handler.workspacePath).toBe('/workspaces/repo-a');
      expect(handler.collectionId).toBe('col-1');
    });

    it('resolves via env CB_COLLECTION_ID + CB_API_URL (the primary external path)', async () => {
      process.env.CB_COLLECTION_ID = 'col-env-2';
      process.env.CB_API_URL = 'http://127.0.0.1:41355';
      fetchSpy.mockResolvedValue(
        new Response(
          JSON.stringify({ id: 'col-env-2', name: 'repo-b', sourcePath: '/workspaces/repo-b' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      // Notice — no repoPath / collectionId in params, only standard MCP init.
      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      );

      const response = JSON.parse(output[0]);
      expect(response.error).toBeUndefined();
      expect(response.result.repoPath).toBe('/workspaces/repo-b');
      expect(response.result.collectionId).toBe('col-env-2');
    });

    it('surfaces a clear error when CB_COLLECTION_ID/CB_API_URL are missing and no other fallback is set', async () => {
      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      );

      const response = JSON.parse(output[0]);
      expect(response.error).toBeDefined();
      expect(response.error.message).toMatch(/CB_COLLECTION_ID/);
      expect(response.error.message).toMatch(/mcp-claude-code-setup\.md/);
    });

    it('falls back to CB_WORKSPACE_ROOT when no collectionId but env workspace is set', async () => {
      process.env.CB_WORKSPACE_ROOT = '/workspaces/legacy-setup';

      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      );

      const response = JSON.parse(output[0]);
      expect(response.error).toBeUndefined();
      expect(response.result.repoPath).toBe('/workspaces/legacy-setup');
      // No collectionId → null (legacy path skips the API call)
      expect(response.result.collectionId).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('surfaces the resolver error when the API says 404', async () => {
      process.env.CB_COLLECTION_ID = 'does-not-exist';
      process.env.CB_API_URL = 'http://localhost:41355';
      fetchSpy.mockResolvedValue(new Response('', { status: 404 }));

      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      );

      const response = JSON.parse(output[0]);
      expect(response.error).toBeDefined();
      expect(response.error.message).toMatch(/not found/);
    });

    it('legacy params.repoPath path sets collectionId=null so internal pool behavior is unchanged', async () => {
      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"repoPath":"/internal/pool/ws","grammarsDir":"/tmp/g"}}',
      );

      const response = JSON.parse(output[0]);
      expect(response.result.repoPath).toBe('/internal/pool/ws');
      expect(response.result.collectionId).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('prefers env GRAMMARS_DIR over the default when no params.grammarsDir is set', async () => {
      process.env.GRAMMARS_DIR = '/custom/grammars';
      process.env.CB_WORKSPACE_ROOT = '/ws';

      await handler.handleMessage(
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      );

      const response = JSON.parse(output[0]);
      expect(response.result.grammarsDir).toBe('/custom/grammars');
    });
  });
});
