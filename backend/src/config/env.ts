import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import * as yup from 'yup';

/**
 * Environment configuration, validated with Yup at boot so the process fails fast
 * with a clear message instead of misbehaving later. Values are never echoed in
 * error output (they may be secrets).
 */
const envSchema = yup.object({
  NODE_ENV: yup
    .string()
    .oneOf(['development', 'test', 'production'] as const)
    .default('development'),
  PORT: yup.number().integer().min(1).max(65535).default(4000),
  LOG_LEVEL: yup
    .string()
    .oneOf(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const)
    .default('info'),
  LOG_PRETTY: yup.boolean().default(false),
  /** Number of trusted reverse-proxy hops in front of the API (0 locally, 1 behind the ALB). */
  TRUST_PROXY: yup.number().integer().min(0).max(5).default(0),
  /** Connection string for the least-privileged application role (`buildora_app`). */
  DATABASE_URL: yup
    .string()
    .required()
    .matches(/^postgres(ql)?:\/\//, { message: 'must be a PostgreSQL connection string' }),
  DATABASE_POOL_MAX: yup.number().integer().min(1).max(100).default(10),
});

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  logLevel: LogLevel;
  logPretty: boolean;
  trustProxy: number;
  databaseUrl: string;
  databasePoolMax: number;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Load `.env` (or `.env.test` under NODE_ENV=test) from the working directory.
 * Never in production: production secrets come from the platform (Secrets Manager).
 * Variables already present in the environment are not overwritten.
 */
export function loadEnvFile(cwd: string = process.cwd()): void {
  if (process.env['NODE_ENV'] === 'production') return;
  const file = resolve(cwd, process.env['NODE_ENV'] === 'test' ? '.env.test' : '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function parseConfig(source: NodeJS.ProcessEnv): AppConfig {
  let env: yup.InferType<typeof envSchema>;
  try {
    env = envSchema.validateSync(source, { abortEarly: false, stripUnknown: true });
  } catch (error) {
    if (error instanceof yup.ValidationError) {
      // Report the variable and rule only — never the value.
      const problems = (error.inner.length > 0 ? error.inner : [error]).map(
        (e) =>
          `${e.path ?? 'unknown'}: ${e.type === 'typeError' ? 'has the wrong type' : (e.type ?? 'invalid')}`,
      );
      throw new ConfigError(problems);
    }
    throw error;
  }

  return {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    logPretty: env.LOG_PRETTY,
    trustProxy: env.TRUST_PROXY,
    databaseUrl: env.DATABASE_URL,
    databasePoolMax: env.DATABASE_POOL_MAX,
  };
}
