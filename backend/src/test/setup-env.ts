import { loadEnvFile } from '../config/env.js';

process.env['NODE_ENV'] = 'test';
loadEnvFile();
