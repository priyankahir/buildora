import { execSync } from 'node:child_process';
import { loadEnvFile } from '../config/env.js';
import { createOwnerClient, seedReferenceData } from '../database/seed.js';

/**
 * Runs once before all test files: brings the test database (buildora_test) to the
 * latest migration and seeds reference data. Tests create their own uniquely named
 * organizations, so no cleanup between runs is needed.
 */
export default async function setup(): Promise<void> {
  process.env['NODE_ENV'] = 'test';
  loadEnvFile();
  const ownerUrl = process.env['MIGRATION_DATABASE_URL'];
  if (!process.env['DATABASE_URL'] || !ownerUrl) return; // database tests will be skipped

  execSync('yarn prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'test' },
  });

  const owner = createOwnerClient(ownerUrl);
  try {
    await seedReferenceData(owner);
  } finally {
    await owner.$disconnect();
  }
}
