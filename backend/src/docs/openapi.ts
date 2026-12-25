import { readFileSync } from 'node:fs';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

/**
 * The OpenAPI spec is hand-written (Yup has no reliable OpenAPI generator) and kept
 * honest by contract tests. Path is the same from src/docs and dist/docs.
 */
const SPEC_URL = new URL('../../openapi/openapi.yaml', import.meta.url);

export function loadOpenApiSpec(): Record<string, unknown> {
  return parse(readFileSync(SPEC_URL, 'utf8')) as Record<string, unknown>;
}

/** Interactive API docs. Mounted only outside production (docs/DEPLOYMENT_GUIDE.md §5). */
export function apiDocsRouter(): Router {
  const spec = loadOpenApiSpec();
  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res.json(spec);
  });
  router.use('/', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'Buildora API' }));
  return router;
}
