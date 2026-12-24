import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  EVENT_ID,
  NEXT_EVENT_CUTOFF_HOURS,
  SESSION_CODE_REGEX,
  STATION_CODE_REGEX,
} from '../config';
import { fail, withStore } from '../ops';
import { getArchiveStore } from '../runtime-store';
import {
  isSessionUsable,
  computeSessionExpiresAt,
  generateParticipantCode,
  normalizeSessionCodeInput,
  normalizeStationCodeInput,
} from '../codes';
import { toPlainRow, type PlainRow } from '../collections';
import { getEventSetting } from './content';
import { logger } from '../logger';

export interface SessionRow {
  id: string;
  shortCode: string;
  createdAt: string;
  expiresAt: string;
  eventId: string;
  isActive: boolean;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ParticipantState {
  session: {
    id: string;
    code: string;
    createdAt: string;
    expiresAt: string;
    isActive: boolean;
  };
  progress: {
    stationId: string;
    completedAt: string;
    method: string;
    codeUsed: string | null;
  }[];
  completedCount: number;
  totalStations: number;
  completedAll: boolean;
  event: {
    id: string;
    title: string;
    eventAt: string | null;
    nextEventAt: string | null;
    isActive: boolean;
  };
}

export function normalizeDeviceId(input: unknown): string | null {
  const value = String(input ?? '').trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : null;
}

function ensureEventOpenInArchive(archive: ReturnType<typeof getArchiveStore>): PlainRow {
  const event = archive.get('eventSettings', EVENT_ID);
  if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
  if (event.isActive === false) {
    fail(423, 'EVENT_INACTIVE', 'Мероприятие сейчас не активно. Получение и ввод кодов приостановлены.');
  }
  return event;
}

function cutoffReached(event: PlainRow, createdAt: Date | string, now: Date): boolean {
  if (!event.nextEventAt) return false;
  const cutoff = new Date(event.nextEventAt).getTime() - NEXT_EVENT_CUTOFF_HOURS * 60 * 60 * 1000;
  return now.getTime() >= cutoff;
}

/** Загружает сеанс участника по коду и проверяет срок действия (включая отсечку перед следующим мероприятием). */
export async function resolveSessionByCode(codeRaw: unknown): Promise<SessionRow | null> {
  const code = normalizeSessionCodeInput(codeRaw);
  if (!SESSION_CODE_REGEX.test(code)) return null;
  const now = new Date();

  const { data: session } = await withStore<PlainRow | null>(
    'participant.session.resolve',
    async (client) => {
      const row = await client.participantSession.findUnique({ where: { shortCode: code } });
      if (!row) return null;
      const archive = getArchiveStore();
      archive.mirrorMany('sessions', [row]);
      return toPlainRow('sessions', row);
    },
    () => {
      const archive = getArchiveStore();
      return archive.findOne('sessions', (row) => row.shortCode === code);
    },
  );
  if (!session || !isSessionUsable(session, now)) return null;

  const event = await getEventSetting();
  if (cutoffReached(event, session.createdAt, now)) return null;
  return session as SessionRow;
}

/** Создаёт новую сессию или возвращает существующую по валидному коду (идемпотентно). */
export async function createOrResumeSession(
  existingCode: unknown,
  deviceIdRaw: unknown,
): Promise<{ session: SessionRow; created: boolean }> {
  const deviceId = normalizeDeviceId(deviceIdRaw);
  const existing = normalizeSessionCodeInput(existingCode);
  const now = new Date();
  const nowIso = now.toISOString();

  const { data } = await withStore(
    'participant.session.create',
    async (client) => {
      return client.$transaction(async (tx) => {
        const event = await tx.eventSetting.findUnique({ where: { id: EVENT_ID } });
        if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
        if (!event.isActive) {
          fail(423, 'EVENT_INACTIVE', 'Мероприятие сейчас не активно. Получение и ввод кодов приостановлены.');
        }

        let session = null as any;
        let created = false;
        if (existing && SESSION_CODE_REGEX.test(existing)) {
          const candidate = await tx.participantSession.findUnique({ where: { shortCode: existing } });
          if (
            candidate &&
            isSessionUsable(candidate, now) &&
            !cutoffReached(toPlainRow('eventSettings', event), candidate.createdAt, now)
          ) {
            session = candidate;
          }
        }

        let analytics: any = null;
        if (!session) {
          const expiresAt = computeSessionExpiresAt(now, event.nextEventAt);
          if (expiresAt.getTime() <= now.getTime()) {
            fail(409, 'SESSION_CUTOFF', 'До следующего мероприятия осталось менее 12 часов — новые коды сессий не выдаются.');
          }

          let shortCode: string | null = null;
          for (let attempt = 0; attempt < 30; attempt += 1) {
            const candidateCode = generateParticipantCode();
            const collision = await tx.participantSession.findUnique({ where: { shortCode: candidateCode } });
            if (!collision) {
              shortCode = candidateCode;
              break;
            }
          }
          if (!shortCode) fail(500, 'CODE_GENERATION_FAILED', 'Не удалось сгенерировать уникальный код сессии');

          session = await tx.participantSession.create({
            data: {
              shortCode,
              createdAt: now,
              expiresAt,
              eventId: event.id,
              isActive: true,
            },
          });
          created = true;
          analytics = await tx.analyticsEvent.create({
            data: {
              sessionId: session.id,
              eventType: 'session_created',
              metadata: { source: 'auto' } as Prisma.InputJsonValue,
            },
          });
        }

        let device: any = null;
        if (deviceId) {
          device = await tx.sessionDevice.upsert({
            where: { sessionId_deviceId: { sessionId: session.id, deviceId } },
            create: { sessionId: session.id, deviceId, lastSeenAt: now },
            update: { lastSeenAt: now, deletedAt: null },
          });
        }

        return {
          session: toPlainRow('sessions', session),
          created,
          analytics: analytics ? toPlainRow('analyticsEvents', analytics) : null,
          device: device ? toPlainRow('sessionDevices', device) : null,
        };
      });
    },
    () => {
      const archive = getArchiveStore();
      const event = ensureEventOpenInArchive(archive);
      let session: PlainRow | null = null;
      let created = false;
      let analytics: PlainRow | null = null;
      let device: PlainRow | null = null;

      if (existing && SESSION_CODE_REGEX.test(existing)) {
        const candidate = archive.findOne('sessions', (row) => row.shortCode === existing);
        if (
          candidate &&
          isSessionUsable(candidate, now) &&
          !cutoffReached(event, candidate.createdAt, now)
        ) {
          session = candidate;
        }
      }

      let changed = false;
      if (!session) {
        const expiresAt = computeSessionExpiresAt(now, event.nextEventAt);
        if (expiresAt.getTime() <= now.getTime()) {
          fail(409, 'SESSION_CUTOFF', 'До следующего мероприятия осталось менее 12 часов — новые коды сессий не выдаются.');
        }
        const used = new Set(archive.all('sessions').map((row) => row.shortCode));
        let shortCode: string | null = null;
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const candidateCode = generateParticipantCode();
          if (!used.has(candidateCode)) {
            shortCode = candidateCode;
            break;
          }
        }
        if (!shortCode) fail(500, 'CODE_GENERATION_FAILED', 'Не удалось сгенерировать уникальный код сессии');
        session = archive.put(
          'sessions',
          {
            id: crypto.randomUUID(),
            shortCode,
            createdAt: nowIso,
            expiresAt: expiresAt.toISOString(),
            eventId: EVENT_ID,
            isActive: true,
            updatedAt: nowIso,
            deletedAt: null,
          },
          { dirty: true, save: false },
        );
        analytics = archive.put(
          'analyticsEvents',
          {
            id: crypto.randomUUID(),
            sessionId: session.id,
            eventType: 'session_created',
            stationId: null,
            metadata: { source: 'archive' },
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          },
          { dirty: true, save: false },
        );
        created = true;
        changed = true;
      }

      if (deviceId) {
        const existingDevice = archive.find(
          'sessionDevices',
          (row) => row.sessionId === session!.id && row.deviceId === deviceId,
        );
        if (existingDevice) {
          device = archive.put(
            'sessionDevices',
            { ...existingDevice, lastSeenAt: nowIso, updatedAt: nowIso, deletedAt: null },
            { dirty: true, save: false },
          );
        } else {
          device = archive.put(
            'sessionDevices',
            {
              id: crypto.randomUUID(),
              sessionId: session.id,
              deviceId,
              createdAt: nowIso,
              lastSeenAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            },
            { dirty: true, save: false },
          );
        }
        changed = true;
      }
      if (changed) archive.save();
      return { session: session!, created, analytics, device };
    },
  );

  if (data.created) logger.info('participant_session_created', { sessionId: data.session.id });
  return { session: data.session as SessionRow, created: data.created };
}

/** Вход по коду сессии на другом устройстве: новая сессия не создаётся, устройство привязывается к существующей. */
export async function resumeSessionByCode(
  codeRaw: unknown,
  deviceIdRaw: unknown,
): Promise<{ session: SessionRow } | null> {
  const session = await resolveSessionByCode(codeRaw);
  if (!session) return null;
  const deviceId = normalizeDeviceId(deviceIdRaw);
  const now = new Date();
  const nowIso = now.toISOString();

  const { data } = await withStore<{ session: PlainRow; analytics?: PlainRow } | null>(
    'participant.session.resume',
    async (client) => {
      return client.$transaction(async (tx) => {
        const current = await tx.participantSession.findUnique({ where: { id: session.id } });
        if (!current || !isSessionUsable(current, now)) return null;
        if (deviceId) {
          await tx.sessionDevice.upsert({
            where: { sessionId_deviceId: { sessionId: current.id, deviceId } },
            create: { sessionId: current.id, deviceId, lastSeenAt: now },
            update: { lastSeenAt: now, deletedAt: null },
          });
        }
        const analytics = await tx.analyticsEvent.create({
          data: {
            sessionId: current.id,
            eventType: 'session_resumed',
            metadata: { via: 'code', deviceBound: Boolean(deviceId) } as Prisma.InputJsonValue,
          },
        });
        return { session: toPlainRow('sessions', current), analytics: toPlainRow('analyticsEvents', analytics) };
      });
    },
    () => {
      const archive = getArchiveStore();
      const current = archive.get('sessions', session.id);
      if (!current || !isSessionUsable(current, now)) return null;
      let changed = false;
      if (deviceId) {
        const existing = archive.find(
          'sessionDevices',
          (row) => row.sessionId === current.id && row.deviceId === deviceId,
        );
        if (existing) {
          archive.put(
            'sessionDevices',
            { ...existing, lastSeenAt: nowIso, updatedAt: nowIso, deletedAt: null },
            { dirty: true, save: false },
          );
        } else {
          archive.put(
            'sessionDevices',
            {
              id: crypto.randomUUID(),
              sessionId: current.id,
              deviceId,
              createdAt: nowIso,
              lastSeenAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            },
            { dirty: true, save: false },
          );
        }
        changed = true;
      }
      archive.put(
        'analyticsEvents',
        {
          id: crypto.randomUUID(),
          sessionId: current.id,
          eventType: 'session_resumed',
          stationId: null,
          metadata: { via: 'code', deviceBound: Boolean(deviceId), source: 'archive' },
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
        { dirty: true, save: false },
      );
      archive.save();
      return { session: toPlainRow('sessions', current) };
    },
  );
  return data ? { session: data.session as SessionRow } : null;
}

/** Собирает прогресс участника по активным станциям. */
export async function buildParticipantState(session: SessionRow): Promise<ParticipantState> {
  const { data } = await withStore(
    'participant.state',
    async (client) => {
      const [progressRows, stationRows, event] = await Promise.all([
        client.participantProgress.findMany({ where: { sessionId: session.id, deletedAt: null } }),
        client.station.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.eventSetting.findUnique({ where: { id: EVENT_ID } }),
      ]);
      const archive = getArchiveStore();
      archive.mirrorMany('progress', progressRows);
      archive.mirrorMany('stations', stationRows);
      if (event) archive.mirrorMany('eventSettings', [event]);
      return {
        progress: progressRows.map((row) => toPlainRow('progress', row)),
        stations: stationRows.map((row) => toPlainRow('stations', row)),
        event: event ? toPlainRow('eventSettings', event) : null,
      };
    },
    () => {
      const archive = getArchiveStore();
      return {
        progress: archive.active('progress').filter((row) => row.sessionId === session.id),
        stations: archive.active('stations'),
        event: archive.get('eventSettings', EVENT_ID),
      };
    },
  );

  const stations = data.stations.filter((s: PlainRow) => !s.deletedAt).sort((a: PlainRow, b: PlainRow) => a.sortOrder - b.sortOrder);
  const progressByStation = new Map(data.progress.map((row: PlainRow) => [row.stationId, row]));
  const progress = stations
    .filter((station: PlainRow) => progressByStation.has(station.id))
    .map((station: PlainRow) => {
      const row = progressByStation.get(station.id)!;
      return {
        stationId: station.id,
        completedAt: row.completedAt,
        method: row.method ?? 'code',
        codeUsed: row.codeUsed ?? null,
      };
    });
  const completedCount = progress.length;
  const totalStations = stations.length;
  const event = data.event ?? { id: EVENT_ID, title: '', eventAt: null, nextEventAt: null, isActive: false };

  return {
    session: {
      id: session.id,
      code: session.shortCode,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      isActive: session.isActive,
    },
    progress,
    completedCount,
    totalStations,
    completedAll: totalStations > 0 && completedCount === totalStations,
    event: {
      id: event.id,
      title: event.title,
      eventAt: event.eventAt ?? null,
      nextEventAt: event.nextEventAt ?? null,
      isActive: event.isActive !== false,
    },
  };
}

/** Фиксирует факт открытия приложения (для аналитики заходов). */
export async function recordAppOpen(sessionId: string | null): Promise<void> {
  const now = new Date();
  const safeSessionId = sessionId && /^[0-9a-f-]{36}$/i.test(sessionId) ? sessionId : null;
  await withStore<void>(
    'analytics.app_open',
    async (client) => {
      const row = await client.analyticsEvent.create({
        data: {
          sessionId: safeSessionId,
          eventType: 'app_open',
          metadata: { source: 'web' } as Prisma.InputJsonValue,
        },
      });
      getArchiveStore().mirrorMany('analyticsEvents', [row]);
    },
    () => {
      const archive = getArchiveStore();
      archive.put(
        'analyticsEvents',
        {
          id: crypto.randomUUID(),
          sessionId: safeSessionId,
          eventType: 'app_open',
          stationId: null,
          metadata: { source: 'web', archive: true },
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          deletedAt: null,
        },
        { dirty: true },
      );
    },
  );
}

interface CodeFailure {
  ok: false;
  errorCode: 'CODE_INVALID' | 'CODE_EXPIRED';
  status: number;
  message: string;
}

interface CodeSuccess {
  ok: true;
  stationId: string;
  stationName: string;
  alreadyCompleted: boolean;
  progress?: PlainRow;
  mirror?: {
    progress?: PlainRow[];
    codes?: PlainRow[];
    analyticsEvents?: PlainRow[];
  };
}

type CodeAttempt = CodeFailure | CodeSuccess;

function normalizeMethod(method: unknown): 'qr' | 'manual' {
  return method === 'qr' ? 'qr' : 'manual';
}

/**
 * Отмечает станцию по цифровому/QR-коду. Код станции может использовать несколько участников
 * в течение 30 минут; повторное сканирование тем же участником идемпотентно.
 */
export async function completeStationByCode(
  session: SessionRow,
  rawCode: unknown,
  rawMethod: unknown,
): Promise<CodeSuccess> {
  const normalized = normalizeStationCodeInput(rawCode);
  const method = normalizeMethod(rawMethod);
  const now = new Date();
  const nowIso = now.toISOString();

  if (!normalized || !STATION_CODE_REGEX.test(normalized)) {
    await recordCodeFailureAnalytics(session.id, null, 'invalid_format', method);
    fail(400, 'CODE_INVALID', 'Введите шестизначный цифровой код');
  }

  const { data, source } = await withStore<CodeAttempt>(
    'participant.complete.code',
    async (client) => {
      return client.$transaction(async (tx) => {
        const event = await tx.eventSetting.findUnique({ where: { id: EVENT_ID } });
        if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
        if (!event.isActive) {
          fail(423, 'EVENT_INACTIVE', 'Мероприятие сейчас не активно. Получение и ввод кодов приостановлены.');
        }

        const codeRow = await tx.code.findUnique({
          where: { code: normalized },
          include: { station: true },
        });

        const recordFailure = async (
          errorCode: CodeFailure['errorCode'],
          status: number,
          message: string,
          stationId: string | null,
        ): Promise<CodeFailure> => {
          await tx.analyticsEvent.create({
            data: {
              sessionId: session.id,
              eventType: 'code_failed',
              stationId,
              metadata: { reason: errorCode, method } as Prisma.InputJsonValue,
            },
          });
          return { ok: false, errorCode, status, message };
        };

        if (!codeRow || codeRow.deletedAt) {
          return recordFailure('CODE_INVALID', 400, 'Код не найден или уже недействителен', null);
        }
        const station = codeRow.station;
        if (!station || station.deletedAt || station.type !== 'CODE') {
          return recordFailure('CODE_INVALID', 400, 'Код не найден или уже недействителен', codeRow.stationId);
        }
        if (new Date(codeRow.expiresAt).getTime() <= now.getTime()) {
          return recordFailure(
            'CODE_EXPIRED',
            410,
            'Срок действия кода истёк (30 минут). Обратитесь к преподавателю за новым кодом.',
            station.id,
          );
        }

        const progressKey = { sessionId_stationId: { sessionId: session.id, stationId: station.id } };
        const existing = await tx.participantProgress.findUnique({ where: progressKey });
        if (existing && !existing.deletedAt) {
          const analytics = await tx.analyticsEvent.create({
            data: {
              sessionId: session.id,
              eventType: 'station_repeat',
              stationId: station.id,
              metadata: { method } as Prisma.InputJsonValue,
            },
          });
          return {
            ok: true as const,
            stationId: station.id,
            stationName: station.name,
            alreadyCompleted: true,
            progress: toPlainRow('progress', existing),
            mirror: { analyticsEvents: [toPlainRow('analyticsEvents', analytics)] },
          };
        }

        const progress = existing
          ? await tx.participantProgress.update({
              where: { id: existing.id },
              data: { completedAt: now, codeUsed: codeRow.code, method, deletedAt: null },
            })
          : await tx.participantProgress.create({
              data: {
                sessionId: session.id,
                stationId: station.id,
                completedAt: now,
                codeUsed: codeRow.code,
                method,
              },
            });

        const updatedCode = await tx.code.update({
          where: { id: codeRow.id },
          data: {
            isUsed: true,
            usedBySession: codeRow.usedBySession ?? session.id,
            useCount: { increment: 1 },
          },
        });

        const analytics = await tx.analyticsEvent.create({
          data: {
            sessionId: session.id,
            eventType: 'station_completed',
            stationId: station.id,
            metadata: { method, alreadyCompleted: false, codeId: codeRow.id } as Prisma.InputJsonValue,
          },
        });

        return {
          ok: true as const,
          stationId: station.id,
          stationName: station.name,
          alreadyCompleted: false,
          progress: toPlainRow('progress', progress),
          // Возвращаем строки для зеркалирования в архив после коммита.
          mirror: {
            progress: [toPlainRow('progress', progress)],
            codes: [toPlainRow('codes', updatedCode)],
            analyticsEvents: [toPlainRow('analyticsEvents', analytics)],
          },
        };
      });
    },
    () => {
      const archive = getArchiveStore();
      const event = ensureEventOpenInArchive(archive);
      void event;
      const recordFailure = (errorCode: CodeFailure['errorCode'], status: number, message: string, stationId: string | null): CodeFailure => {
        archive.put(
          'analyticsEvents',
          {
            id: crypto.randomUUID(),
            sessionId: session.id,
            eventType: 'code_failed',
            stationId,
            metadata: { reason: errorCode, method, source: 'archive' },
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          },
          { dirty: true, save: false },
        );
        archive.save();
        return { ok: false, errorCode, status, message };
      };

      const codeRow = archive.findOne('codes', (row) => row.code === normalized);
      if (!codeRow || codeRow.deletedAt) {
        return recordFailure('CODE_INVALID', 400, 'Код не найден или уже недействителен', null);
      }
      const station = archive.get('stations', codeRow.stationId);
      if (!station || station.deletedAt || station.type !== 'CODE') {
        return recordFailure('CODE_INVALID', 400, 'Код не найден или уже недействителен', codeRow.stationId);
      }
      if (new Date(codeRow.expiresAt).getTime() <= now.getTime()) {
        return recordFailure(
          'CODE_EXPIRED',
          410,
          'Срок действия кода истёк (30 минут). Обратитесь к преподавателю за новым кодом.',
          station.id,
        );
      }
      const existing = archive.findOne(
        'progress',
        (row) => row.sessionId === session.id && row.stationId === station.id,
      );
      if (existing && !existing.deletedAt) {
        archive.put(
          'analyticsEvents',
          {
            id: crypto.randomUUID(),
            sessionId: session.id,
            eventType: 'station_repeat',
            stationId: station.id,
            metadata: { method, source: 'archive' },
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          },
          { dirty: true, save: false },
        );
        archive.save();
        return { ok: true, stationId: station.id, stationName: station.name, alreadyCompleted: true, progress: existing };
      }

      const progress = archive.put(
        'progress',
        existing
          ? { ...existing, completedAt: nowIso, codeUsed: codeRow.code, method, updatedAt: nowIso, deletedAt: null }
          : {
              id: crypto.randomUUID(),
              sessionId: session.id,
              stationId: station.id,
              completedAt: nowIso,
              codeUsed: codeRow.code,
              method,
              updatedAt: nowIso,
              deletedAt: null,
            },
        { dirty: true, save: false },
      );
      archive.put(
        'codes',
        {
          ...codeRow,
          isUsed: true,
          usedBySession: codeRow.usedBySession ?? session.id,
          useCount: Number(codeRow.useCount ?? 0) + 1,
          updatedAt: nowIso,
        },
        { dirty: true, save: false },
      );
      archive.put(
        'analyticsEvents',
        {
          id: crypto.randomUUID(),
          sessionId: session.id,
          eventType: 'station_completed',
          stationId: station.id,
          metadata: { method, alreadyCompleted: false, codeId: codeRow.id, source: 'archive' },
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
        { dirty: true, save: false },
      );
      archive.save();
      return { ok: true, stationId: station.id, stationName: station.name, alreadyCompleted: false, progress };
    },
  );

  // Зеркалируем в архив результаты успешной операции с БД.
  if (source === 'database' && data.ok && data.mirror) {
    const archive = getArchiveStore();
    if (data.mirror.progress) archive.mirrorMany('progress', data.mirror.progress);
    if (data.mirror.codes) archive.mirrorMany('codes', data.mirror.codes);
    if (data.mirror.analyticsEvents) archive.mirrorMany('analyticsEvents', data.mirror.analyticsEvents);
  }

  if (!data.ok) fail(data.status, data.errorCode, data.message);
  const { mirror: _mirror, ...success } = data;
  return success;
}

async function recordCodeFailureAnalytics(
  sessionId: string,
  stationId: string | null,
  reason: string,
  method: string,
): Promise<void> {
  const now = new Date();
  await withStore<void>(
    'analytics.code_failed',
    async (client) => {
      const row = await client.analyticsEvent.create({
        data: {
          sessionId,
          eventType: 'code_failed',
          stationId,
          metadata: { reason, method } as Prisma.InputJsonValue,
        },
      });
      getArchiveStore().mirrorMany('analyticsEvents', [row]);
    },
    () => {
      const archive = getArchiveStore();
      archive.put(
        'analyticsEvents',
        {
          id: crypto.randomUUID(),
          sessionId,
          eventType: 'code_failed',
          stationId,
          metadata: { reason, method, source: 'archive' },
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          deletedAt: null,
        },
        { dirty: true },
      );
    },
  );
}

/** Засчитывает этап-подписку по факту перехода по ссылке (проверить подписку технически невозможно). */
export async function completeLinkStation(
  session: SessionRow,
  slugRaw: unknown,
): Promise<{ stationId: string; stationName: string; alreadyCompleted: boolean; linkUrl: string }> {
  const slug = String(slugRaw ?? '').trim();
  const now = new Date();
  const nowIso = now.toISOString();

  type LinkResult =
    | {
        ok: true;
        stationId: string;
        stationName: string;
        alreadyCompleted: boolean;
        linkUrl: string;
        progress?: PlainRow;
        mirror?: { progress?: PlainRow[]; analyticsEvents?: PlainRow[] };
      }
    | { ok: false; status: number; errorCode: string; message: string };

  const { data, source } = await withStore<LinkResult>(
    'participant.complete.link',
    async (client) => {
      return client.$transaction(async (tx) => {
        const event = await tx.eventSetting.findUnique({ where: { id: EVENT_ID } });
        if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
        if (!event.isActive) {
          fail(423, 'EVENT_INACTIVE', 'Мероприятие сейчас не активно. Получение и ввод кодов приостановлены.');
        }
        const station = await tx.station.findUnique({ where: { slug } });
        if (!station || station.deletedAt || station.type !== 'LINK' || !station.linkUrl) {
          return { ok: false as const, status: 404, errorCode: 'STATION_NOT_FOUND', message: 'Этап не найден' };
        }
        const existing = await tx.participantProgress.findUnique({
          where: { sessionId_stationId: { sessionId: session.id, stationId: station.id } },
        });
        if (existing && !existing.deletedAt) {
          const analytics = await tx.analyticsEvent.create({
            data: {
              sessionId: session.id,
              eventType: 'link_clicked',
              stationId: station.id,
              metadata: { alreadyCompleted: true, linkUrl: station.linkUrl } as Prisma.InputJsonValue,
            },
          });
          return {
            ok: true as const,
            stationId: station.id,
            stationName: station.name,
            alreadyCompleted: true,
            linkUrl: station.linkUrl,
            progress: toPlainRow('progress', existing),
            mirror: { analyticsEvents: [toPlainRow('analyticsEvents', analytics)] },
          };
        }

        const progress = existing
          ? await tx.participantProgress.update({
              where: { id: existing.id },
              data: { completedAt: now, codeUsed: null, method: 'link', deletedAt: null },
            })
          : await tx.participantProgress.create({
              data: { sessionId: session.id, stationId: station.id, completedAt: now, codeUsed: null, method: 'link' },
            });
        const analytics = await tx.analyticsEvent.create({
          data: {
            sessionId: session.id,
            eventType: 'station_completed',
            stationId: station.id,
            metadata: { method: 'link', alreadyCompleted: false, linkUrl: station.linkUrl } as Prisma.InputJsonValue,
          },
        });
        return {
          ok: true as const,
          stationId: station.id,
          stationName: station.name,
          alreadyCompleted: false,
          linkUrl: station.linkUrl,
          progress: toPlainRow('progress', progress),
          mirror: {
            progress: [toPlainRow('progress', progress)],
            analyticsEvents: [toPlainRow('analyticsEvents', analytics)],
          },
        };
      });
    },
    () => {
      const archive = getArchiveStore();
      ensureEventOpenInArchive(archive);
      const station = archive.findOne('stations', (row) => row.slug === slug && !row.deletedAt);
      if (!station || station.type !== 'LINK' || !station.linkUrl) {
        return { ok: false as const, status: 404, errorCode: 'STATION_NOT_FOUND', message: 'Этап не найден' };
      }
      const existing = archive.findOne(
        'progress',
        (row) => row.sessionId === session.id && row.stationId === station.id,
      );
      const analyticsRow: PlainRow = {
        id: crypto.randomUUID(),
        sessionId: session.id,
        eventType: existing && !existing.deletedAt ? 'link_clicked' : 'station_completed',
        stationId: station.id,
        metadata: {
          method: 'link',
          alreadyCompleted: Boolean(existing && !existing.deletedAt),
          linkUrl: station.linkUrl,
          source: 'archive',
        },
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };
      if (existing && !existing.deletedAt) {
        archive.put('analyticsEvents', analyticsRow, { dirty: true, save: false });
        archive.save();
        return {
          ok: true as const,
          stationId: station.id,
          stationName: station.name,
          alreadyCompleted: true,
          linkUrl: station.linkUrl,
          progress: existing,
        };
      }
      const progress = archive.put(
        'progress',
        existing
          ? { ...existing, completedAt: nowIso, codeUsed: null, method: 'link', updatedAt: nowIso, deletedAt: null }
          : {
              id: crypto.randomUUID(),
              sessionId: session.id,
              stationId: station.id,
              completedAt: nowIso,
              codeUsed: null,
              method: 'link',
              updatedAt: nowIso,
              deletedAt: null,
            },
        { dirty: true, save: false },
      );
      archive.put('analyticsEvents', analyticsRow, { dirty: true, save: false });
      archive.save();
      return {
        ok: true as const,
        stationId: station.id,
        stationName: station.name,
        alreadyCompleted: false,
        linkUrl: station.linkUrl,
        progress,
      };
    },
  );

  if (source === 'database' && data.ok && data.mirror) {
    const archive = getArchiveStore();
    if (data.mirror.progress) archive.mirrorMany('progress', data.mirror.progress);
    if (data.mirror.analyticsEvents) archive.mirrorMany('analyticsEvents', data.mirror.analyticsEvents);
  }
  if (!data.ok) fail(data.status, data.errorCode, data.message);
  const { mirror: _mirror, ...success } = data;
  return success;
}
