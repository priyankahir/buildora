import { loadEnvFile } from '../config/env.js';
import { createOwnerClient, seedReferenceData } from './seed.js';

loadEnvFile();
const url = process.env['MIGRATION_DATABASE_URL'];
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required to seed reference data.');
  process.exit(1);
}

const prisma = createOwnerClient(url);
try {
  const { upserted, stale } = await seedReferenceData(prisma);
  console.log(`Seeded ${upserted} permissions.`);
  if (stale.length > 0) console.warn(`Permissions no longer in code: ${stale.join(', ')}`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
