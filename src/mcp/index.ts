import type { FastifyInstance } from 'fastify';
import { loadConfig, mcpPoolConfig } from '../config.js';
import { logger } from '../lib/logger.js';

// Pool
export { McpPool } from './pool/mcp-pool.js';
export type { McpPoolOptions, PoolHandle } from './pool/mcp-pool.js';
export { PoolSlot } from './pool/pool-slot.js';
export { WaitQueue } from './pool/wait-queue.js';

// Health
export { mcpPoolHealthRoute } from './health/mcp-pool-health.js';
export type { McpPoolHealthOptions } from './health/mcp-pool-health.js';

// Validation
export { validatePath, PathValidationError } from './validation/path-validator.js';

// Tools
export { TOOL_NAMES } from './tools/registry.js';
export type { ToolName, ToolHandler, ToolRegistry } from './tools/registry.js';

// Worker
export { McpWorkerHandler } from './server/mcp-worker.js';

// Types
export type {
  JsonRpcRequest,
  JsonRpcResponse,
  JsonRpcNotification,
  JsonRpcErrorObject,
  McpInitializeParams,
  McpInitializeResult,
  McpToolCallParams,
  McpToolCallResult,
  PoolSlotState,
  PoolHealthStats,
  SymbolLocation,
  CodeChunk,
  ExpandedNode,
  DefinitionResult,
  ImportEdge,
  DependencyEdge,
  DependencyResult,
  MapReduceResult,
} from './types.js';

// Re-import for factory
import { McpPool } from './pool/mcp-pool.js';
import { mcpPoolHealthRoute } from './health/mcp-pool-health.js';

/**
 * Create and start an MCP pool, then register the health endpoint on a Fastify app.
 *
 * Reads MCP_POOL_SIZE and MCP_MAX_WAITERS from validated config.
 */
export async function setupMcpPool(
  app: FastifyInstance,
  options: {
    poolSize?: number;
    maxWaiters?: number;
    acquireTimeoutMs?: number;
    workerPath?: string;
  } = {},
): Promise<McpPool> {
  const config = loadConfig();

  const {
    poolSize = config.MCP_POOL_SIZE,
    maxWaiters = config.MCP_MAX_WAITERS,
    acquireTimeoutMs = mcpPoolConfig.acquireTimeoutMs,
    workerPath = new URL('./server/mcp-worker.js', import.meta.url).pathname,
  } = options;

  const pool = new McpPool({
    poolSize,
    maxWaiters,
    acquireTimeoutMs,
    workerPath,
    grammarsDir: config.GRAMMARS_DIR,
  });

  await pool.start();

  logger.info(
    { poolSize, maxWaiters },
    'MCP process pool started',
  );

  // Register health endpoint
  app.register(mcpPoolHealthRoute, {
    getHealthStats: () => pool.getHealthStats(),
  });

  // Graceful shutdown
  app.addHook('onClose', async () => {
    await pool.shutdown();
    logger.info('MCP process pool shut down');
  });

  return pool;
}
