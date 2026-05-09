import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '../helpers/setup.js';

describe('GET /api/health', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createTestApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 with status ok and uptime', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('ok');
    expect(typeof body.uptime).toBe('number');
    expect(body.uptime).toBeGreaterThanOrEqual(0);
  });
});

describe('GET /api/health/ready', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    // loadConfig() requires REDIS_URL; provide a default for tests
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:56379';
    app = await createTestApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 or 503 with checks object', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health/ready',
    });

    const body = response.json();
    expect(['ready', 'degraded', 'not_ready']).toContain(body.status);
    expect(body.checks).toBeDefined();
    expect(body.checks).toHaveProperty('postgres');
    expect(body.checks).toHaveProperty('redis');
  });
});
