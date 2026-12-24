import { initializeRuntime } from './bootstrap';
import { config } from './config';
import { createApp } from './app';
import { prisma } from './db';
import { logger } from './logger';
import { startSchedulers, stopSchedulers } from './schedulers';
import { runtime } from './state';

async function main(): Promise<void> {
  await initializeRuntime();
  const app = createApp();
  startSchedulers();

  const server = app.listen(config.port, () => {
    logger.info('api_listening', {
      url: `http://127.0.0.1:${config.port}`,
      dbOnline: runtime.dbOnline,
      env: config.nodeEnv,
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('api_shutdown_started', { signal });
    stopSchedulers();
    server.close(() => {
      prisma
        .$disconnect()
        .catch(() => undefined)
        .finally(() => {
          logger.info('api_stopped');
          process.exit(0);
        });
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  // Причина уже содержит понятное сообщение (например, отсутствие миграций или ADMIN_ACCESS_CODE).
  console.error(error instanceof Error ? error.message : error);
  logger.error('api_start_failed', { error });
  process.exit(1);
});
