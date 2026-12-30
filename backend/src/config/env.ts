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

  /** Public origin of the web app, e.g. https://app.buildora.com (email links, Origin check). */
  APP_ORIGIN: yup
    .string()
    .required()
    .matches(/^https?:\/\/[^/\s]+$/, { message: 'must be an origin like https://app.example.com' }),
  /** HMAC secret for access tokens. At least 32 characters of randomness. */
  JWT_ACCESS_SECRET: yup.string().required().min(32),
  ACCESS_TOKEN_TTL_SECONDS: yup.number().integer().min(60).max(3600).default(600),
  REFRESH_TOKEN_TTL_DAYS: yup.number().integer().min(1).max(60).default(14),
  SESSION_ABSOLUTE_DAYS: yup.number().integer().min(1).max(90).default(30),
  /** Secure cookies (HTTPS only). Forced on in production; tests run over plain HTTP. */
  COOKIE_SECURE: yup.boolean().default(true),

  /** 32-byte key (64 hex characters) that encrypts authenticator-app secrets at rest. */
  MFA_ENCRYPTION_KEY: yup
    .string()
    .required()
    .matches(/^[0-9a-fA-F]{64}$/, { message: 'must be 64 hex characters' }),

  /** 32-byte key (64 hex characters) that encrypts full customer PAN numbers at rest. */
  KYC_ENCRYPTION_KEY: yup
    .string()
    .required()
    .matches(/^[0-9a-fA-F]{64}$/, { message: 'must be 64 hex characters' }),

  /** Redis/Memurai for shared rate-limit counters. Required in production. */
  REDIS_URL: yup
    .string()
    .matches(/^rediss?:\/\//, {
      message: 'must be a redis:// or rediss:// URL',
      excludeEmptyString: true,
    })
    .optional(),

  /** Email delivery: "file" writes .eml files (development), "memory" is for tests. */
  EMAIL_TRANSPORT: yup
    .string()
    .oneOf(['file', 'memory'] as const)
    .default('file'),
  EMAIL_FROM: yup.string().default('Buildora <no-reply@buildora.local>'),
  EMAIL_FILE_DIR: yup.string().default('tmp/mail'),

  /** File storage (Phase 6.5): "local" keeps files on disk (development), "s3" a private bucket. */
  STORAGE_DRIVER: yup
    .string()
    .oneOf(['local', 's3'] as const)
    .default('local'),
  /** Folder for the local driver, relative to the backend working directory. */
  STORAGE_LOCAL_DIR: yup.string().default('tmp/storage'),
  /** Private bucket and its region (s3 driver). Credentials come from the default AWS chain. */
  S3_BUCKET: yup.string().optional(),
  S3_REGION: yup.string().optional(),
});

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface AuthConfig {
  jwtAccessSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  sessionAbsoluteDays: number;
  cookieSecure: boolean;
}

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  logLevel: LogLevel;
  logPretty: boolean;
  trustProxy: number;
  databaseUrl: string;
  databasePoolMax: number;
  appOrigin: string;
  auth: AuthConfig;
  mfa: { encryptionKey: string };
  kyc: { encryptionKey: string };
  redisUrl: string | undefined;
  email: { transport: 'file' | 'memory'; from: string; fileDir: string };
  storage: StorageConfig;
}

export interface StorageConfig {
  driver: 'local' | 's3';
  /** Local driver root (absolute or relative to the working directory). */
  localDir: string;
  s3Bucket: string | undefined;
  s3Region: string | undefined;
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

  const isProduction = env.NODE_ENV === 'production';
  const problems: string[] = [];
  if (isProduction && !env.REDIS_URL) problems.push('REDIS_URL: required in production');
  if (isProduction && !env.APP_ORIGIN.startsWith('https://')) {
    problems.push('APP_ORIGIN: must use https in production');
  }
  if (isProduction && env.EMAIL_TRANSPORT !== 'file') {
    // Real delivery (SES/SMTP) is added with deployment (Phase 10).
    problems.push('EMAIL_TRANSPORT: memory transport is for tests only');
  }
  if (isProduction && env.STORAGE_DRIVER === 'local') {
    // Files on one server's disk are lost on redeploy and are not shared between instances.
    problems.push('STORAGE_DRIVER: local storage is for development only; use s3');
  }
  if (env.STORAGE_DRIVER === 's3' && !env.S3_BUCKET) problems.push('S3_BUCKET: required for s3');
  if (env.STORAGE_DRIVER === 's3' && !env.S3_REGION) problems.push('S3_REGION: required for s3');
  if (env.KYC_ENCRYPTION_KEY.toLowerCase() === env.MFA_ENCRYPTION_KEY.toLowerCase()) {
    problems.push('KYC_ENCRYPTION_KEY: must differ from MFA_ENCRYPTION_KEY');
  }
  if (problems.length > 0) throw new ConfigError(problems);

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    logPretty: env.LOG_PRETTY,
    trustProxy: env.TRUST_PROXY,
    databaseUrl: env.DATABASE_URL,
    databasePoolMax: env.DATABASE_POOL_MAX,
    appOrigin: env.APP_ORIGIN,
    auth: {
      jwtAccessSecret: env.JWT_ACCESS_SECRET,
      accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      sessionAbsoluteDays: env.SESSION_ABSOLUTE_DAYS,
      // Never allow insecure cookies in production, whatever the env says.
      cookieSecure: isProduction ? true : env.COOKIE_SECURE,
    },
    mfa: { encryptionKey: env.MFA_ENCRYPTION_KEY },
    kyc: { encryptionKey: env.KYC_ENCRYPTION_KEY },
    redisUrl: env.REDIS_URL || undefined,
    email: { transport: env.EMAIL_TRANSPORT, from: env.EMAIL_FROM, fileDir: env.EMAIL_FILE_DIR },
    storage: {
      driver: env.STORAGE_DRIVER,
      localDir: env.STORAGE_LOCAL_DIR,
      s3Bucket: env.S3_BUCKET || undefined,
      s3Region: env.S3_REGION || undefined,
    },
  };
}
