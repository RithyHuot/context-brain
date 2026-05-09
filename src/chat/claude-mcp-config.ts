import { writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

/**
 * Write a per-request Claude Code MCP config to a temp file.
 *
 * Claude Code's `--mcp-config <path>` flag reads a JSON file that declares
 * one or more MCP servers. We generate a fresh file per chat turn because:
 *
 *   - The gateway URL is per-collection (`/mcp/:collectionId/rpc`).
 *   - The HMAC token is per-turn (expires in ~5 min).
 *   - We never want the file to outlive the request — `cleanup()` runs in
 *     the route's `finally`.
 *
 * The file is mode `0600` (owner read/write only); the token embedded in
 * it is a bearer credential for our gateway.
 *
 * The `"context-brain"` server name is deliberately stable — the
 * `--allowed-tools "mcp__context-brain__*"` sandbox pattern in Claude's
 * invocation depends on this exact name.
 */

export interface WriteMcpConfigInput {
  /** Full URL to the gateway RPC endpoint, e.g. `http://127.0.0.1:41355/mcp/<collectionId>/rpc`. */
  gatewayUrl: string;
  /** Per-turn HMAC token minted by `gateway-auth.mintToken`. */
  token: string;
}

export interface McpConfigHandle {
  /** Absolute filesystem path of the config file — pass this to `--mcp-config`. */
  path: string;
  /** Remove the file. Idempotent; safe to call multiple times or in a `finally`. */
  cleanup: () => void;
}

/** The server name the sandbox allowlist keys off. Do NOT change without
 *  also updating CLAUDE_ALLOWED_TOOL_PATTERN in provider-commands.ts and
 *  the parser's ALLOWED_TOOL_PREFIX. */
export const MCP_SERVER_NAME = 'context-brain';

export function writeMcpConfig(input: WriteMcpConfigInput): McpConfigHandle {
  if (!input.gatewayUrl) throw new Error('writeMcpConfig: gatewayUrl is required');
  if (!input.token) throw new Error('writeMcpConfig: token is required');

  const configPayload = {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: 'http' as const,
        url: input.gatewayUrl,
        headers: {
          'X-MCP-Token': input.token,
        },
      },
    },
  };

  const path = join(tmpdir(), `context-brain-mcp-${randomUUID()}.json`);
  writeFileSync(path, JSON.stringify(configPayload), {
    encoding: 'utf-8',
    mode: 0o600,
  });

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    try {
      unlinkSync(path);
    } catch {
      // File already gone (manual delete, OS tmp cleanup). Treat as success.
    }
  };

  return { path, cleanup };
}
