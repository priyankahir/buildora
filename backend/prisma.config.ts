/**
 * Prisma CLI configuration (Prisma 7).
 *
 * The CLI (migrate, studio) connects as the schema OWNER role via
 * MIGRATION_DATABASE_URL. The running application never uses this role; it connects
 * as `buildora_app` via DATABASE_URL (docs/TENANT_ISOLATION.md §4.2).
 */
import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

const envFile = process.env['NODE_ENV'] === 'test' ? '.env.test' : '.env';
if (process.env['NODE_ENV'] !== 'production' && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx src/database/seed.cli.ts',
  },
  datasource: {
    url: process.env['MIGRATION_DATABASE_URL'],
  },
});
