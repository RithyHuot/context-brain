import type { FastifyInstance } from 'fastify';
import type { McpPool } from '../pool/mcp-pool.js';
import { loadConfig } from '../../config.js';
import { getDb } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { mcpHttpGatewayPlugin } from './mcp-http-gateway.js';

export { mintToken, verifyToken } from './gateway-auth.js';
export type { MintTokenInput, VerifyResult } from './gateway-auth.js';
export { SessionStore } from './session-store.js';
export type { SessionRecord, SessionStoreOptions } from './session-store.js';
export { TOOL_DESCRIPTORS, isKnownTool } from './tool-schemas.js';
export type { McpToolDescriptor } from './tool-schemas.js';
export { mcpHttpGatewayPlugin } from './mcp-http-gateway.js';
export type { GatewayDeps } from './mcp-http-gateway.js';

/**
 * Register the MCP HTTP gateway on a Fastify app when `CLAUDE_MCP_ENABLED`
 * is true. No-op (and no route registered) when disabled — callers can
 * invoke this unconditionally from bootstrap.
 *
 * The gateway owns its SessionStore; the app's `onClose` hook (registered
 * inside the plugin) releases outstanding slots on shutdown.
 */
export async function setupMcpGateway(
  app: FastifyInstance,
  pool: McpPool,
): Promise<void> {
  const config = loadConfig();
  if (!config.CLAUDE_MCP_ENABLED) {
    logger.debug('CLAUDE_MCP_ENABLED=false — skipping MCP HTTP gateway registration');
    return;
  }
  // loadConfig() already refuses to boot if CLAUDE_MCP_ENABLED=true without
  // MCP_GATEWAY_TOKEN_SECRET, so this cast is safe here.
  const tokenSecret = config.MCP_GATEWAY_TOKEN_SECRET as string;

  await app.register(async (instance) => {
    await mcpHttpGatewayPlugin(instance, {
      db: getDb(),
      pool,
      tokenSecret,
      tokenTtlMs: config.MCP_GATEWAY_TOKEN_TTL_MS,
      sessionIdleMs: config.MCP_GATEWAY_SESSION_IDLE_MS,
    });
  });

  logger.info(
    { tokenTtlMs: config.MCP_GATEWAY_TOKEN_TTL_MS, sessionIdleMs: config.MCP_GATEWAY_SESSION_IDLE_MS },
    'MCP HTTP gateway registered at POST /mcp/:collectionId/rpc',
  );
}
