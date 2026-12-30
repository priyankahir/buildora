import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** Ports of the end-to-end servers (beside `yarn dev` on 3000/4000). */
export const API_PORT = 4100;
export const WEB_PORT = 3100;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');
export const BACKEND_DIR = resolve(repoRoot, 'backend');

/** Where the API writes emails and files during the tests (relative to backend/, gitignored). */
export const MAIL_DIR_FROM_BACKEND = 'tmp/e2e-mail';
export const STORAGE_DIR_FROM_BACKEND = 'tmp/e2e-storage';
export const MAIL_DIR = resolve(BACKEND_DIR, MAIL_DIR_FROM_BACKEND);
