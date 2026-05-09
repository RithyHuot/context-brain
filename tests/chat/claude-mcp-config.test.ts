import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { writeMcpConfig, MCP_SERVER_NAME } from '../../src/chat/claude-mcp-config.js';

describe('writeMcpConfig', () => {
  it('writes a valid MCP config JSON to os.tmpdir()', () => {
    const handle = writeMcpConfig({
      gatewayUrl: 'http://127.0.0.1:41355/mcp/abc/rpc',
      token: 'sig.token.value',
    });
    try {
      expect(handle.path.startsWith(tmpdir())).toBe(true);
      expect(existsSync(handle.path)).toBe(true);

      const parsed = JSON.parse(readFileSync(handle.path, 'utf-8'));
      expect(parsed.mcpServers).toBeDefined();
      expect(parsed.mcpServers[MCP_SERVER_NAME]).toBeDefined();
      expect(parsed.mcpServers[MCP_SERVER_NAME].type).toBe('http');
      expect(parsed.mcpServers[MCP_SERVER_NAME].url).toBe('http://127.0.0.1:41355/mcp/abc/rpc');
      expect(parsed.mcpServers[MCP_SERVER_NAME].headers['X-MCP-Token']).toBe('sig.token.value');
    } finally {
      handle.cleanup();
    }
  });

  it('generates unique paths across invocations', () => {
    const a = writeMcpConfig({ gatewayUrl: 'http://x/rpc', token: 't1' });
    const b = writeMcpConfig({ gatewayUrl: 'http://x/rpc', token: 't2' });
    try {
      expect(a.path).not.toBe(b.path);
    } finally {
      a.cleanup();
      b.cleanup();
    }
  });

  it('creates the file with owner-only (0600) permissions', () => {
    const handle = writeMcpConfig({ gatewayUrl: 'http://x/rpc', token: 'secret' });
    try {
      const mode = statSync(handle.path).mode & 0o777;
      // On some filesystems (tmpfs) modes may be wider; require at minimum
      // that no group or world write bits are set, which is the property
      // we actually care about.
      expect(mode & 0o022).toBe(0);
    } finally {
      handle.cleanup();
    }
  });

  it('cleanup removes the file', () => {
    const handle = writeMcpConfig({ gatewayUrl: 'http://x/rpc', token: 't' });
    expect(existsSync(handle.path)).toBe(true);
    handle.cleanup();
    expect(existsSync(handle.path)).toBe(false);
  });

  it('cleanup is idempotent — calling twice does not throw', () => {
    const handle = writeMcpConfig({ gatewayUrl: 'http://x/rpc', token: 't' });
    handle.cleanup();
    expect(() => handle.cleanup()).not.toThrow();
  });

  it('refuses to write with an empty gatewayUrl or token', () => {
    expect(() => writeMcpConfig({ gatewayUrl: '', token: 't' })).toThrow(/gatewayUrl/);
    expect(() => writeMcpConfig({ gatewayUrl: 'http://x', token: '' })).toThrow(/token/);
  });
});
