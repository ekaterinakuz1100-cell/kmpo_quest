import { COLLECTION_NAMES, type PlainRow, toPlainRow } from '../collections';
import { EVENT_ID, config } from '../config';
import { computeSessionExpiresAt } from '../codes';
import { logger } from '../logger';
import { withStore } from '../ops';
import { getArchiveStore } from '../runtime-store';
import { runtime } from '../state';
import { waitIfSyncing } from '../sync';

export interface CleanupResult {
  at: string;
  source: 'database' | 'archive';
  sessionsExpired: number;
  stationCodesExpired: number;
  adminSessionsExpired: number;
  tombstonesPruned: number;
}

function pruneCutoff(): Date {
  return new Date(Date.now() - config.tombstoneRetentionDays * 24 * 60 * 60 * 1000);
}

/**
 * Фоновая очистка:
 *  - коды сессий: 2 недели или за 12 часов до следующего мероприятия (что раньше);
 *  - коды станций: 30 минут;
 *  - сессии админки: по истечении/отзыву;
 *  - старые tombstones (не старше retention).
 * ВАЖНО: коллекция users (спецкоды админа и преподавателей) не затрагивается никогда.
 */
export async function runCleanup(reason = 'cron'): Promise<CleanupResult> {
  await waitIfSyncing();
  const now = new Date();
  const cutoffRetention = pruneCutoff();

  const { data, source } = await withStore<Omit<CleanupResult, 'at' | 'source'>>(
    'background.cleanup',
    async (client) => {
      return client.$transaction(async (tx) => {
        const event = await tx.eventSetting.findUnique({ where: { id: EVENT_ID } });
        const nextEventAt = event?.nextEventAt ?? null;
        let sessionsExpired = 0;
        let stationCodesExpired = 0;
        let adminSessionsExpired = 0;

        // 1. Коды сессий участников.
        const openSessions = await tx.participantSession.findMany({ where: { deletedAt: null } });
        const expiredSessionIds: string[] = [];
        for (const session of openSessions) {
          const effectiveExpiry = computeSessionExpiresAt(session.createdAt, nextEventAt);
          const storedExpiry = new Date(session.expiresAt);
          const expiry = Math.min(effectiveExpiry.getTime(), storedExpiry.getTime());
          if (expiry <= now.getTime()) expiredSessionIds.push(session.id);
        }

        if (expiredSessionIds.length > 0) {
          await tx.participantProgress.updateMany({
            where: { sessionId: { in: expiredSessionIds }, deletedAt: null },
            data: { deletedAt: now, updatedAt: now },
          });
          await tx.sessionDevice.updateMany({
            where: { sessionId: { in: expiredSessionIds }, deletedAt: null },
            data: { deletedAt: now, updatedAt: now },
          });
          await tx.participantSession.updateMany({
            where: { id: { in: expiredSessionIds } },
            data: { deletedAt: now, isActive: false, updatedAt: now },
          });
          sessionsExpired = expiredSessionIds.length;
        }

        // 2. Коды станций (TTL 30 минут). soft-delete; старые tombstones удалятся ниже.
        const expiredCodes = await tx.code.findMany({
          where: { deletedAt: null, expiresAt: { lte: now } },
          select: { id: true },
        });
        const expiredCodeIds = expiredCodes.map((row) => row.id);
        if (expiredCodeIds.length > 0) {
          await tx.code.updateMany({
            where: { id: { in: expiredCodeIds } },
            data: { deletedAt: now, updatedAt: now },
          });
          stationCodesExpired = expiredCodeIds.length;
        }

        // 3. Сессии админки: истёкшие или отозванные.
        const expiredAdminSessions = await tx.adminSession.findMany({
          where: {
            deletedAt: null,
            OR: [{ expiresAt: { lte: now } }, { revokedAt: { not: null } }],
          },
          select: { id: true },
        });
        const expiredAdminSessionIds = expiredAdminSessions.map((row) => row.id);
        if (expiredAdminSessionIds.length > 0) {
          await tx.adminSession.updateMany({
            where: { id: { in: expiredAdminSessionIds } },
            data: { deletedAt: now, updatedAt: now },
          });
          adminSessionsExpired = expiredAdminSessionIds.length;
        }

        // Снимки изменённых строк для зеркалирования в архив.
        const [updatedSessions, updatedProgress, updatedDevices, updatedCodes, updatedAdminSessions] =
          await Promise.all([
            expiredSessionIds.length
              ? tx.participantSession.findMany({ where: { id: { in: expiredSessionIds } } })
              : Promise.resolve([]),
            expiredSessionIds.length
              ? tx.participantProgress.findMany({ where: { sessionId: { in: expiredSessionIds } } })
              : Promise.resolve([]),
            expiredSessionIds.length
              ? tx.sessionDevice.findMany({ where: { sessionId: { in: expiredSessionIds } } })
              : Promise.resolve([]),
            expiredCodeIds.length ? tx.code.findMany({ where: { id: { in: expiredCodeIds } } }) : Promise.resolve([]),
            expiredAdminSessionIds.length
              ? tx.adminSession.findMany({ where: { id: { in: expiredAdminSessionIds } } })
              : Promise.resolve([]),
          ]);

        // 4. Физически удаляем только давние tombstones. users исключены полностью.
        let tombstonesPruned = 0;
        const whereOldTombstone = { deletedAt: { not: null, lt: cutoffRetention } };
        const pruneOrder = [
          'participantProgress',
          'sessionDevice',
          'code',
          'adminSession',
          'participantSession',
          'analyticsEvent',
          'program',
          'direction',
          'contentBlock',
          'scheduleContent',
          'station',
        ] as const;
        for (const model of pruneOrder) {
          const delegate = (tx as any)[model];
          const result = await delegate.deleteMany({ where: whereOldTombstone });
          tombstonesPruned += result.count;
        }

        return {
          sessionsExpired,
          stationCodesExpired,
          adminSessionsExpired,
          tombstonesPruned,
          mirror: {
            sessions: updatedSessions.map((row) => toPlainRow('sessions', row)),
            progress: updatedProgress.map((row) => toPlainRow('progress', row)),
            sessionDevices: updatedDevices.map((row) => toPlainRow('sessionDevices', row)),
            codes: updatedCodes.map((row) => toPlainRow('codes', row)),
            adminSessions: updatedAdminSessions.map((row) => toPlainRow('adminSessions', row)),
          },
        };
      }, { timeout: 30_000 });
    },
    () => {
      const archive = getArchiveStore();
      const event = archive.get('eventSettings', EVENT_ID);
      const nextEventAt = event?.nextEventAt ?? null;
      const nowIso = now.toISOString();
      let sessionsExpired = 0;
      let stationCodesExpired = 0;
      let adminSessionsExpired = 0;
      const expiredSessionIds = new Set<string>();
      let changed = false;

      for (const session of archive.active('sessions')) {
        const expiry = Math.min(
          computeSessionExpiresAt(new Date(session.createdAt), nextEventAt).getTime(),
          new Date(session.expiresAt).getTime(),
        );
        if (expiry > now.getTime()) continue;
        expiredSessionIds.add(session.id);
        archive.put('sessions', { ...session, deletedAt: nowIso, isActive: false, updatedAt: nowIso }, { dirty: true, save: false });
        sessionsExpired += 1;
        changed = true;
      }
      if (expiredSessionIds.size > 0) {
        for (const row of archive.active('progress')) {
          if (expiredSessionIds.has(row.sessionId)) {
            archive.put('progress', { ...row, deletedAt: nowIso, updatedAt: nowIso }, { dirty: true, save: false });
          }
        }
        for (const row of archive.active('sessionDevices')) {
          if (expiredSessionIds.has(row.sessionId)) {
            archive.put('sessionDevices', { ...row, deletedAt: nowIso, updatedAt: nowIso }, { dirty: true, save: false });
          }
        }
      }
      for (const row of archive.active('codes')) {
        if (new Date(row.expiresAt).getTime() <= now.getTime()) {
          archive.put('codes', { ...row, deletedAt: nowIso, updatedAt: nowIso }, { dirty: true, save: false });
          stationCodesExpired += 1;
          changed = true;
        }
      }
      for (const row of archive.active('adminSessions')) {
        if (new Date(row.expiresAt).getTime() <= now.getTime() || row.revokedAt) {
          archive.put('adminSessions', { ...row, deletedAt: nowIso, updatedAt: nowIso }, { dirty: true, save: false });
          adminSessionsExpired += 1;
          changed = true;
        }
      }
      if (changed) archive.save();
      const pruned = archive.pruneTombstones(cutoffRetention.getTime());
      // Коды сотрудников никогда не очищаются — users даже не перебирается.
      return {
        sessionsExpired,
        stationCodesExpired,
        adminSessionsExpired,
        tombstonesPruned: pruned,
      };
    },
  );

  // Архив получает изменённые строки и избавляется от давних tombstones (кроме users).
  if (source === 'database') {
    const archive = getArchiveStore();
    const mirror = (data as any).mirror as Record<string, PlainRow[]> | undefined;
    if (mirror) {
      for (const name of ['sessions', 'progress', 'sessionDevices', 'codes', 'adminSessions'] as const) {
        if (mirror[name]?.length) archive.mirrorMany(name, mirror[name]);
      }
    }
    archive.pruneTombstones(cutoffRetention.getTime());
  }
  const archive = getArchiveStore();
  // Страховка: даже если в архиве остались пользователи с истёкшим/пустым полем, не трогаем их.
  for (const user of archive.all('users')) {
    if (!user.accessCode) {
      logger.error('Обнаружена запись пользователя без accessCode — очистка её не изменяет', { userId: user.id });
    }
  }

  const result: CleanupResult = {
    at: now.toISOString(),
    source,
    sessionsExpired: (data as any).sessionsExpired,
    stationCodesExpired: (data as any).stationCodesExpired,
    adminSessionsExpired: (data as any).adminSessionsExpired,
    tombstonesPruned: (data as any).tombstonesPruned,
  };
  runtime.lastCleanupAt = result.at;
  if (result.sessionsExpired + result.stationCodesExpired + result.tombstonesPruned > 0) {
    logger.info('background_cleanup_completed', { reason, ...result });
  }
  return result;
}
