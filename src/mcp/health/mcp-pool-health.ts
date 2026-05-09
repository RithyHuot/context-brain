import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import type { PoolHealthStats } from '../types.js';

export interface McpPoolHealthOptions extends FastifyPluginOptions {
  getHealthStats: () => PoolHealthStats;
}

/**
 * Fastify plugin that registers GET /api/health/mcp-pool
 * returning MCP process pool statistics.
 */
export async function mcpPoolHealthRoute(
  app: FastifyInstance,
  options: McpPoolHealthOptions,
): Promise<void> {
  app.get('/api/health/mcp-pool', async (_request, reply) => {
    const stats = options.getHealthStats();
    return reply.status(200).send(stats);
  });
}
