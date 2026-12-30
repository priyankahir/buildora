import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { BACKEND_DIR, MAIL_DIR } from './env.js';

/**
 * Before the run: bring the test database (buildora_test, from backend/.env.test) to the
 * latest migration and seed the permission catalogue, exactly as the backend's own
 * integration tests do. Tests create uniquely named users and organizations, so nothing
 * is deleted from the database. Only the run's mailbox folder is emptied.
 */
export default function globalSetup(): void {
  const env = { ...process.env, NODE_ENV: 'test' };
  execSync('yarn prisma migrate deploy', { cwd: BACKEND_DIR, env, stdio: 'pipe' });
  execSync('yarn prisma db seed', { cwd: BACKEND_DIR, env, stdio: 'pipe' });
  rmSync(MAIL_DIR, { recursive: true, force: true });
  mkdirSync(MAIL_DIR, { recursive: true });
}
