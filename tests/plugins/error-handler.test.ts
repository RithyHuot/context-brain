import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { errorHandlerPlugin } from '../../src/plugins/error-handler.js';
import { AppError } from '../../src/lib/errors.js';

describe('errorHandlerPlugin', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    await app.register(errorHandlerPlugin);

    app.get('/not-found', async () => {
      throw AppError.notFound('Widget', 'abc-123');
    });

    app.get('/validation', async () => {
      throw AppError.validation('Bad input', [
        { path: 'name', message: 'Required' },
      ]);
    });

    app.get('/conflict', async () => {
      throw AppError.conflict('Already exists');
    });

    app.get('/unknown', async () => {
      throw new Error('unexpected boom');
    });

    app.get('/schema-route', {
      schema: {
        querystring: {
          type: 'object',
          required: ['q'],
          properties: { q: { type: 'string' } },
        },
      },
    }, async () => ({ ok: true }));

    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('formats AppError.notFound as 404 with error shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/not-found' });

    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message).toContain('Widget');
    expect(body.error.message).toContain('abc-123');
  });

  it('formats AppError.validation as 400 with details', async () => {
    const res = await app.inject({ method: 'GET', url: '/validation' });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toBe('Bad input');
    expect(body.error.details).toEqual([{ path: 'name', message: 'Required' }]);
  });

  it('formats AppError.conflict as 409', async () => {
    const res = await app.inject({ method: 'GET', url: '/conflict' });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
  });

  it('formats unknown Error as 500 INTERNAL_ERROR without leaking message', async () => {
    const res = await app.inject({ method: 'GET', url: '/unknown' });

    expect(res.statusCode).toBe(500);
    const body = res.json();
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(body.error.message).toBe('An unexpected error occurred');
    expect(JSON.stringify(body)).not.toContain('unexpected boom');
  });

  it('handles Fastify JSON schema validation errors as 400 VALIDATION_ERROR', async () => {
    const res = await app.inject({ method: 'GET', url: '/schema-route' });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toBeDefined();
  });

  it('omits details field when AppError has no details', async () => {
    const res = await app.inject({ method: 'GET', url: '/conflict' });

    const body = res.json();
    expect(body.error).not.toHaveProperty('details');
  });
});
