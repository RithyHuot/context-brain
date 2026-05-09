import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadConfig } from '../config.js';
import { createRedisConnection } from '../lib/redis.js';
import { buildHealthReadyResponse } from '../health/health-route.js';
import { getProviderStatus } from '../chat/cli-resolver.js';

const { Pool } = pg;

const startedAt = new Date();

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/health — liveness check
  app.get('/', async (_request, reply) => {
    const uptimeSeconds = Math.floor((new Date().getTime() - startedAt.getTime()) / 1000);
    return reply.send({
      status: 'ok',
      uptime: uptimeSeconds,
    });
  });

  // GET /api/health/ready — readiness check
  app.get('/ready', async (_request, reply) => {
    const config = loadConfig();

    // Check PostgreSQL (temporary connection, does not share the Drizzle singleton)
    let postgresOk = false;
    let pool: pg.Pool | null = null;
    try {
      pool = new Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 3000 });
      const result = await pool.query('SELECT 1');
      postgresOk = result.rows.length > 0;
    } catch {
      postgresOk = false;
    } finally {
      if (pool) await pool.end();
    }

    // Check Redis (temporary connection, does not share the singleton)
    let redisOk = false;
    let redis;
    try {
      redis = createRedisConnection('health-check', {
        connectTimeout: 3000,
        lazyConnect: true,
        maxRetriesPerRequest: 0,
      });
      await redis.connect();
      const pong = await redis.ping();
      redisOk = pong === 'PONG';
    } catch {
      redisOk = false;
    } finally {
      if (redis) {
        redis.disconnect();
      }
    }

    const response = await buildHealthReadyResponse({
      postgresOk,
      redisOk,
      ollamaBaseUrl: config.OLLAMA_URL,
      providers: getProviderStatus(),
    });

    const httpStatus = response.status === 'not_ready' ? 503 : 200;
    return reply.status(httpStatus).send(response);
  });
}
