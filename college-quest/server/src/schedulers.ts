import cron, { type ScheduledTask } from 'node-cron';
import { config } from './config';
import { logger } from './logger';
import { runCleanup } from './services/cleanup';
import { syncNow } from './sync';

let syncTimer: NodeJS.Timeout | null = null;
let cleanupTask: ScheduledTask | null = null;

/** Запускает периодическую синхронизацию и cron-очистку. */
export function startSchedulers(): void {
  if (syncTimer) return;

  syncTimer = setInterval(() => {
    syncNow('interval').catch((error) => {
      logger.error('Периодическая синхронизация завершилась ошибкой', { error });
    });
  }, config.syncIntervalSeconds * 1000);
  syncTimer.unref?.();

  const expression = cron.validate(config.cleanupCron) ? config.cleanupCron : '* * * * *';
  if (expression !== config.cleanupCron) {
    logger.warn('Некорректное выражение CLEANUP_CRON — используется значение по умолчанию', {
      configured: config.cleanupCron,
      fallback: expression,
    });
  }
  cleanupTask = cron.schedule(expression, () => {
    runCleanup('cron').catch((error) => {
      logger.error('Фоновая очистка завершилась ошибкой', { error });
    });
  });

  // Первичная очистка после старта (не блокирует HTTP-сервер).
  setImmediate(() => {
    runCleanup('startup').catch((error) => {
      logger.error('Стартовая очистка завершилась ошибкой', { error });
    });
  });

  logger.info('schedulers_started', {
    syncIntervalSeconds: config.syncIntervalSeconds,
    cleanupCron: expression,
    tombstoneRetentionDays: config.tombstoneRetentionDays,
  });
}

export function stopSchedulers(): void {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
  if (cleanupTask) {
    try {
      cleanupTask.stop();
    } catch {
      // ignore
    }
    cleanupTask = null;
  }
}
