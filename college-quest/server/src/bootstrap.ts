import { ArchiveStore } from './archive';
import { ensureBaselineInArchive, ensureBaselineInDb } from './baseline';
import { config } from './config';
import { pingDb } from './db';
import { logger } from './logger';
import { setArchiveStore } from './runtime-store';
import { runtime } from './state';
import { configureSync, syncNow } from './sync';

/**
 * Инициализация хранилища:
 *  - при доступной БД: синхронизирует архив → БД, создаёт недостающий базовый контент/админа,
 *    затем подтягивает БД → архив;
 *  - при недоступной БД: поднимает приложение в архивном режиме, создаёт базовый контент в архиве.
 * Все операции идемпотентны; повторный запуск безопасен.
 */
export async function initializeRuntime(): Promise<ArchiveStore> {
  const archive = new ArchiveStore(config.archivePath);
  setArchiveStore(archive);
  configureSync(archive);

  const reachable = await pingDb();
  if (!reachable) {
    runtime.dbOnline = false;
    runtime.dbOfflineSince = new Date().toISOString();
    ensureBaselineInArchive(archive);
    logger.warn('Запуск в архивном режиме: PostgreSQL недоступна. Используется локальный архив.', {
      archivePath: config.archivePath,
      dirty: archive.meta.dirty,
    });
  } else {
    const firstSync = await syncNow('startup');
    if (!firstSync.ok && firstSync.reason === 'error') {
      throw new Error(
        'Не удалось выполнить синхронизацию с PostgreSQL. Проверьте, что база создана и миграции применены: npm run db:deploy.',
      );
    }

    if (runtime.dbOnline) {
      const baseline = await ensureBaselineInDb(archive);
      const secondSync = await syncNow('startup-baseline');
      if (!secondSync.ok && secondSync.reason === 'error') {
        throw new Error(
          'Не удалось применить базовый контент к PostgreSQL. Проверьте миграции: npm run db:deploy.',
        );
      }
      if (!runtime.dbOnline) ensureBaselineInArchive(archive);
      logger.info('Базовый контент готов', {
        createdInDb: baseline.created,
        adminCreated: baseline.adminCreated,
      });
    } else {
      // Соединение оборвалось между проверкой и синхронизацией — работаем из архива.
      ensureBaselineInArchive(archive);
    }
  }

  logger.info('runtime_initialized', {
    dbOnline: runtime.dbOnline,
    archivePath: config.archivePath,
    archiveDirty: archive.meta.dirty,
    archiveCollections: archive.collectionCounts(),
    ...(runtime.dbOnline ? { lastSyncAt: runtime.lastSyncAt } : { offlineSince: runtime.dbOfflineSince }),
  });
  return archive;
}
