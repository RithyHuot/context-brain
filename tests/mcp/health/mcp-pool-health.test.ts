import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Fastify from 'fastify';
import { mcpPoolHealthRoute } from '../../../src/mcp/health/mcp-pool-health.js';
import type { PoolHealthStats } from '../../../src/mcp/types.js';

describe('GET /api/health/mcp-pool', () => {
  let app: ReturnType<typeof Fastify>;
  let mockGetHealthStats: () => PoolHealthStats;

  beforeEach(async () => {
    app = Fastify();

    mockGetHealthStats = vi.fn(() => ({
      available: 3,
      busy: 1,
      dead: 0,
      waitQueueDepth: 0,
      poolSize: 4,
    }));

    app.register(mcpPoolHealthRoute, { getHealthStats: mockGetHealthStats });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should return 200 with pool stats', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health/mcp-pool',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toEqual({
      available: 3,
      busy: 1,
      dead: 0,
      waitQueueDepth: 0,
      poolSize: 4,
    });
  });

  it('should reflect updated stats', async () => {
    (mockGetHealthStats as any).mockReturnValue({
      available: 0,
      busy: 2,
      dead: 2,
      waitQueueDepth: 50,
      poolSize: 4,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/health/mcp-pool',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.available).toBe(0);
    expect(body.dead).toBe(2);
    expect(body.waitQueueDepth).toBe(50);
  });

  it('should set correct content-type header', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health/mcp-pool',
    });

    expect(response.headers['content-type']).toMatch(/application\/json/);
  });
});
