import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@buildora/shared';
import { errorHandler } from '../middlewares/error-handler.js';
import { AppError, NotFoundError } from '../shared/errors/app-error.js';
import { buildTestApp, fakeDatabase, silentLogger } from '../test/helpers.js';

describe('API foundation', () => {
  it('GET /api/v1/health/live returns ok', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET /api/v1/health/ready returns ok when the database responds', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: { status: 'ok', checks: { database: 'ok', redis: 'not_configured' } },
    });
  });

  it('readiness returns 503 without leaking the underlying error', async () => {
    const database = fakeDatabase({
      ping: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2')),
    });
    const res = await request(buildTestApp({ database })).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|hunter2|10\.0\.0\.5/);
  });

  it('unknown routes return the standard 404 envelope with a request id', async () => {
    const res = await request(buildTestApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('echoes a safe incoming X-Request-Id and replaces an unsafe one', async () => {
    const app = buildTestApp();
    const safe = await request(app).get('/api/v1/health/live').set('X-Request-Id', 'req-12345678');
    expect(safe.headers['x-request-id']).toBe('req-12345678');

    const unsafe = await request(app).get('/api/v1/health/live').set('X-Request-Id', '<script>');
    expect(unsafe.headers['x-request-id']).not.toBe('<script>');
    expect(unsafe.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health/live');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/health/live')
      .set('Content-Type', 'application/json')
      .send('{"broken": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('rejects bodies over the size limit with 413', async () => {
    const huge = JSON.stringify({ blob: 'x'.repeat(1024 * 1024 + 10) });
    const res = await request(buildTestApp())
      .post('/api/v1/health/live')
      .set('Content-Type', 'application/json')
      .send(huge);
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('serves API docs outside production only', async () => {
    const dev = await request(buildTestApp()).get('/api/docs/openapi.json');
    expect(dev.status).toBe(200);
    expect(dev.body.openapi).toBe('3.1.0');

    const prod = await request(buildTestApp({ isProduction: true })).get('/api/docs/openapi.json');
    expect(prod.status).toBe(404);
  });
});

describe('error handler', () => {
  function appThatThrows(error: unknown) {
    const app = express();
    app.get('/boom', () => {
      throw error;
    });
    app.use(errorHandler(silentLogger));
    return app;
  }

  it('turns unexpected errors into a generic 500 without internals', async () => {
    const res = await request(appThatThrows(new Error('SELECT * FROM secret_table failed'))).get(
      '/boom',
    );
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
    });
    expect(JSON.stringify(res.body)).not.toContain('secret_table');
  });

  it('passes AppError code, status, message and details through', async () => {
    const err = new AppError(ErrorCode.CONFLICT, 'Unit is not available.', {
      details: [{ field: 'unitId', message: 'Already on hold' }],
    });
    const res = await request(appThatThrows(err)).get('/boom');
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: 'CONFLICT',
      message: 'Unit is not available.',
      details: [{ field: 'unitId', message: 'Already on hold' }],
    });
  });

  it('async errors (Express 5) reach the handler', async () => {
    const app = express();
    app.get('/boom', async () => {
      await Promise.resolve();
      throw new NotFoundError();
    });
    app.use(errorHandler(silentLogger));
    const res = await request(app).get('/boom');
    expect(res.status).toBe(404);
  });
});
