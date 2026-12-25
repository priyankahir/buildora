import { createApp } from './app.js';
import { ConfigError, loadEnvFile, parseConfig } from './config/env.js';
import { assertSafeDatabaseRole, createDatabaseProbe } from './database/database-probe.js';
import { createPrismaClient } from './database/prisma.js';
import { signInUnavailable } from './middlewares/authenticate.js';
import { createLogger } from './shared/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  loadEnvFile();
  const config = parseConfig(process.env);
  const logger = createLogger(config);

  const prisma = createPrismaClient(config);
  const database = createDatabaseProbe(prisma);

  // Tenant isolation depends on RLS, which privileged roles bypass. Refuse to run.
  const role = await assertSafeDatabaseRole(database);
  logger.info({ dbRole: role.roleName }, 'Database connection verified');

  // Sign-in arrives in Phase 4; until then every protected route answers 401.
  const app = createApp({ config, logger, database, prisma, authenticator: signInUnavailable });
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.nodeEnv }, 'Buildora API listening');
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    const force = setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    server.close(() => {
      prisma
        .$disconnect()
        .catch((err: unknown) => {
          logger.error({ err }, 'Error while disconnecting from the database');
        })
        .finally(() => {
          process.exit(0);
        });
    });
  };
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

main().catch((error: unknown) => {
  // The logger may not exist yet (e.g. invalid config), so use stderr directly.
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('Buildora API failed to start:', error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
