import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import * as yup from 'yup';
import { errorHandler } from '../error-handler.js';
import { validate, validated } from '../validate.js';
import { silentLogger } from '../../test/helpers.js';

const bodySchema = yup.object({
  name: yup.string().trim().required().max(50),
  floors: yup.number().integer().min(1).required(),
});

function buildApp() {
  const app = express();
  app.use(express.json());
  app.post('/projects', validate({ body: bodySchema }), (req, res) => {
    res.json({ data: validated(req, 'body', bodySchema) });
  });
  app.use(errorHandler(silentLogger));
  return app;
}

describe('validate middleware', () => {
  it('passes cast and trimmed values to the handler', async () => {
    const res = await request(buildApp())
      .post('/projects')
      .send({ name: '  Sunrise  ', floors: '12' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ name: 'Sunrise', floors: 12 });
  });

  it('strips unknown fields (mass-assignment guard)', async () => {
    const res = await request(buildApp())
      .post('/projects')
      .send({ name: 'Sunrise', floors: 3, organizationId: 'someone-elses-org', isAdmin: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ name: 'Sunrise', floors: 3 });
  });

  it('returns 422 with every field error', async () => {
    const res = await request(buildApp()).post('/projects').send({ floors: 0 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const fields = (res.body.error.details as { field: string }[]).map((d) => d.field).sort();
    expect(fields).toEqual(['floors', 'name']);
  });

  it('never echoes a submitted value in type errors', async () => {
    const res = await request(buildApp())
      .post('/projects')
      .send({ name: 'Sunrise', floors: '234567890123'.split('').join('-') });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain('2-3-4-5');
  });

  it('answers 422 (not 500) when a custom transform meets an unexpected type', async () => {
    const schema = yup.object({
      code: yup
        .string()
        .transform((v: string) => v.replace(/-/g, ''))
        .required(),
    });
    const app = express();
    app.use(express.json());
    app.post('/x', validate({ body: schema }), (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler(silentLogger));
    const res = await request(app)
      .post('/x')
      .send({ code: ['234567890123'] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).not.toContain('234567890123');
  });
});
