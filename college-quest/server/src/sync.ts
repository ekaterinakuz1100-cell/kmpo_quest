import { Prisma } from '@prisma/client';
import type { ArchiveStore } from './archive';
import {
  COLLECTIONS,
  COLLECTION_NAMES,
  SYNC_INSERT_ORDER,
  type ArchiveCollections,
  type CollectionName,
  type PlainRow,
  emptyCollections,
  idFieldOf,
  idOfRow,
  rowUpdatedAt,
  samePayload,
  toDbData,
  toPlainRow,
} from './collections';
import { prisma, isConnectivityError, pingDb } from './db';
import { logger } from './logger';
import { runtime } from './state';

export interface SyncResult {
  ok: boolean;
  reason?: 'offline' | 'error';
  skipped?: boolean;
  conflicts?: number;
  unresolved?: number;
  created?: number;
  updated?: number;
  source?: string;
}

interface ConflictRecord {
  [key: string]: unknown;
  collection: CollectionName;
  id: string;
  winner: 'archive' | 'database' | 'skipped';
  reason: string;
  archiveUpdatedAt?: string;
  databaseUpdatedAt?: string;
}

let archiveRef: ArchiveStore | null = null;
let activeSync: Promise<SyncResult> | null = null;

export function configureSync(archive: ArchiveStore): void {
  archiveRef = archive;
}

/** Ждёт завершения текущей синхронизации, чтобы HTTP-запросы не пересекались с merge. */
export async function waitIfSyncing(): Promise<void> {
  while (activeSync) {
    try {
      await activeSync;
    } catch {
      // ошибка уже залогирована; запрос продолжит работу через архив
    }
  }
}

export function isSyncing(): boolean {
  return Boolean(activeSync);
}

function markOffline(error: unknown, source: string): void {
  const message = error instanceof Error ? error.message : String(error);
  const wasOnline = runtime.dbOnline;
  runtime.dbOnline = false;
  runtime.lastDbError = message;
  if (!runtime.dbOfflineSince) runtime.dbOfflineSince = new Date().toISOString();
  if (wasOnline) {
    logger.warn('database_offline', {
      source,
      error: message,
      message: 'PostgreSQL недоступна — включается локальный архив',
    });
  }
}

function markOnline(): void {
  const wasOffline = !runtime.dbOnline;
  runtime.dbOnline = true;
  runtime.lastDbError = null;
  if (wasOffline && runtime.dbOfflineSince) {
    logger.info('database_online', {
      offlineSince: runtime.dbOfflineSince,
      message: 'Соединение с PostgreSQL восстановлено',
    });
  }
  runtime.dbOfflineSince = null;
}

async function performMerge(): Promise<SyncResult & { conflictsList: ConflictRecord[] }> {
  if (!archiveRef) throw new Error('Sync не сконфигурирован: archiveRef отсутствует');
  const archive = archiveRef;
  const conflicts: ConflictRecord[] = [];
  let unresolved = 0;
  let createdCount = 0;
  let updatedCount = 0;

  // Все чтения и записи БД выполняются в одной транзакции.
  // Архив обновляется только после успешного коммита.
  const txResult = await prisma.$transaction(
    async (tx) => {
      const dbRows = new Map<CollectionName, Map<string, PlainRow>>();
      for (const name of COLLECTION_NAMES) {
        const cfg = COLLECTIONS[name];
        const delegate = (tx as any)[cfg.model];
        const rows: Record<string, any>[] = await delegate.findMany();
        dbRows.set(name, new Map(rows.map((row) => [idOfRow(name, row), toPlainRow(name, row)])));
      }

      const merged: ArchiveCollections = emptyCollections();
      let localCreated = 0;
      let localUpdated = 0;

      const registerUnresolved = (
        collection: CollectionName,
        id: string,
        reason: string,
        localArchive: PlainRow | null,
        dbRow: PlainRow | null,
      ) => {
        unresolved += 1;
        conflicts.push({
          collection,
          id,
          winner: 'skipped',
          reason,
          archiveUpdatedAt: localArchive?.updatedAt,
          databaseUpdatedAt: dbRow?.updatedAt,
        });
        if (localArchive) merged[collection][id] = localArchive;
      };

      for (const name of SYNC_INSERT_ORDER) {
        const cfg = COLLECTIONS[name];
        const delegate = (tx as any)[cfg.model];
        const archiveRows = archive.all(name);
        const dbMap = dbRows.get(name)!;
        const ids = new Set<string>([...archiveRows.map((row) => idOfRow(name, row)), ...dbMap.keys()]);

        for (const id of ids) {
          const a = archive.get(name, id);
          const d = dbMap.get(id) ?? null;

          if (cfg.neverDelete) {
            // Пользователи и их спецкоды: только upsert, никаких удалений и обнуления accessCode.
            if (!d && a) {
              const payload = { ...a };
              try {
                const created = await delegate.create({ data: toDbData(name, payload) });
                merged[name][id] = toPlainRow(name, created);
                localCreated += 1;
              } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003'].includes(error.code)) {
                  registerUnresolved(name, id, `${error.code}: ${error.message.split('\n').pop() || 'constraint'}`, a, d);
                } else {
                  throw error;
                }
              }
            } else if (d && !a) {
              merged[name][id] = d;
            } else if (d && a) {
              if (samePayload(name, a, d)) {
                // Данные совпадают — оставляем версию БД (она гарантированно актуальна).
                merged[name][id] = d;
              } else {
                const ta = rowUpdatedAt(a);
                const td = rowUpdatedAt(d);
                if (ta > td) {
                  conflicts.push({
                    collection: name,
                    id,
                    winner: 'archive',
                    reason: 'локальные данные новее; accessCode при этом не изменяется',
                    archiveUpdatedAt: a.updatedAt,
                    databaseUpdatedAt: d.updatedAt,
                  });
                  const update = toDbData(name, a, 'update');
                  delete update.accessCode;
                  try {
                    const updated = await delegate.update({
                      where: { [idFieldOf(name)]: id },
                      data: update,
                    });
                    merged[name][id] = toPlainRow(name, updated);
                    localUpdated += 1;
                  } catch (error) {
                    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003'].includes(error.code)) {
                      registerUnresolved(name, id, `${error.code}: ${error.message.split('\n').pop() || 'constraint'}`, a, d);
                    } else {
                      throw error;
                    }
                  }
                } else {
                  conflicts.push({
                    collection: name,
                    id,
                    winner: 'database',
                    reason: ta === td ? 'равные метки времени, разные данные — приоритет БД' : 'версия БД новее',
                    archiveUpdatedAt: a.updatedAt,
                    databaseUpdatedAt: d.updatedAt,
                  });
                  merged[name][id] = d;
                }
              }
            }
            continue;
          }

          // Коллекции с soft-delete / tombstones.
          if (!d && a) {
            if (a.deletedAt) {
              // Удалено в архиве, в БД строки уже нет — оставляем tombstone в архиве.
              merged[name][id] = a;
            } else {
              try {
                const payload = { ...a };
                const created = await delegate.create({ data: toDbData(name, payload) });
                merged[name][id] = toPlainRow(name, created);
                localCreated += 1;
              } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003'].includes(error.code)) {
                  registerUnresolved(name, id, `${error.code}: ${error.message.split('\n').pop() || 'constraint'}`, a, d);
                } else {
                  throw error;
                }
              }
            }
          } else if (d && !a) {
            merged[name][id] = d;
          } else if (d && a) {
            if (samePayload(name, a, d)) {
              merged[name][id] = d;
            } else {
              const ta = rowUpdatedAt(a);
              const td = rowUpdatedAt(d);
              if (ta > td) {
                conflicts.push({
                  collection: name,
                  id,
                  winner: 'archive',
                  reason: a.deletedAt ? 'локальный tombstone новее' : 'локальные данные новее',
                  archiveUpdatedAt: a.updatedAt,
                  databaseUpdatedAt: d.updatedAt,
                });
                try {
                  const updated = await delegate.update({
                    where: { [idFieldOf(name)]: id },
                    data: toDbData(name, a, 'update'),
                  });
                  merged[name][id] = toPlainRow(name, updated);
                  localUpdated += 1;
                } catch (error) {
                  if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003'].includes(error.code)) {
                    registerUnresolved(name, id, `${error.code}: ${error.message.split('\n').pop() || 'constraint'}`, a, d);
                  } else {
                    throw error;
                  }
                }
              } else {
                conflicts.push({
                  collection: name,
                  id,
                  winner: 'database',
                  reason: ta === td ? 'равные метки времени, разные данные — приоритет БД' : 'версия БД новее',
                  archiveUpdatedAt: a.updatedAt,
                  databaseUpdatedAt: d.updatedAt,
                });
                merged[name][id] = d;
              }
            }
          }
        }
      }

      return { merged, localCreated, localUpdated };
    },
    { timeout: 60_000, maxWait: 15_000 },
  );

  createdCount += txResult.localCreated;
  updatedCount += txResult.localUpdated;

  const now = new Date().toISOString();
  archive.replaceCollections(txResult.merged, {
    dirty: unresolved > 0,
    lastSyncAt: now,
  });

  runtime.lastSyncConflicts = conflicts.length;
  for (const conflict of conflicts) {
    logger.warn('sync_conflict', conflict);
  }

  return {
    ok: true,
    conflicts: conflicts.length,
    unresolved,
    created: createdCount,
    updated: updatedCount,
    conflictsList: conflicts,
  };
}

async function doSync(source: string): Promise<SyncResult> {
  if (!archiveRef) throw new Error('Sync не сконфигурирован');
  const archive = archiveRef;

  const reachable = await pingDb();
  if (!reachable) {
    if (runtime.dbOnline) {
      markOffline(new Error('PostgreSQL не отвечает на SELECT 1'), source);
    } else if (!runtime.dbOfflineSince) {
      runtime.dbOfflineSince = new Date().toISOString();
    }
    runtime.lastSyncSource = source;
    return { ok: false, reason: 'offline', source };
  }

  const wasOffline = !runtime.dbOnline;
  // Если БД только что поднялась, сначала выполняем merge, и только потом
  // открываем приложению доступ к прямым операциям с БД.
  const needMerge = wasOffline || archive.meta.dirty;

  if (!needMerge) {
    markOnline();
    runtime.lastSyncSource = source;
    return { ok: true, skipped: true, source };
  }

  try {
    const result = await performMerge();
    markOnline();
    runtime.lastSyncAt = new Date().toISOString();
    runtime.lastSyncSource = source;
    logger.info('archive_sync_completed', {
      source,
      createdInDb: result.created,
      updatedInDb: result.updated,
      conflicts: result.conflicts,
      unresolved: result.unresolved,
      idempotent: true,
    });
    return { ...result, source };
  } catch (error) {
    if (isConnectivityError(error)) {
      markOffline(error, source);
      return { ok: false, reason: 'offline', source };
    }
    logger.error('archive_sync_failed', { source, error });
    return { ok: false, reason: 'error', source };
  }
}

/** Идемпотентная синхронизация архива и PostgreSQL. */
export async function syncNow(source = 'manual'): Promise<SyncResult> {
  if (activeSync) return activeSync;
  activeSync = doSync(source).finally(() => {
    activeSync = null;
  });
  return activeSync;
}

export function recordDatabaseFailure(error: unknown, source: string): void {
  markOffline(error, source);
}
