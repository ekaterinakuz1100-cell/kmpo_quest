import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { ArchiveStore } from './archive';
import { COLLECTIONS, type CollectionName, type PlainRow } from './collections';
import {
  EVENT_ID,
  PARTICIPANT_ALPHABET,
  SESSION_CODE_REGEX,
  STATION_CODE_REGEX,
  STAFF_CODE_MIN_LENGTH,
  config,
} from './config';
import { prisma } from './db';
import { logger } from './logger';
import {
  CONTENT_BLOCKS_SEED,
  DIRECTIONS_SEED,
  EVENT_SEED,
  SCHEDULE_SEED,
  STATIONS_SEED,
} from './seed-data';

export function normalizeAccessCode(value: string): string {
  return String(value ?? '').trim().toUpperCase();
}

/** Проверка спецкода сотрудника: он не должен пересекаться с кодами участников и станций. */
export function validateStaffAccessCode(codeRaw: string): string {
  const code = normalizeAccessCode(codeRaw);
  if (code.length < STAFF_CODE_MIN_LENGTH) {
    throw new Error(`Спецкод сотрудника должен быть не короче ${STAFF_CODE_MIN_LENGTH} символов`);
  }
  if (SESSION_CODE_REGEX.test(code)) {
    throw new Error('Спецкод сотрудника совпадает по формату с кодом участника (SXXXXXXX). Выберите другой код.');
  }
  if (STATION_CODE_REGEX.test(code)) {
    throw new Error('Спецкод сотрудника не может состоять только из 6 цифр (формат кода станции).');
  }
  if (!/^[A-Z0-9-]+$/.test(code)) {
    throw new Error('Спецкод сотрудника может содержать только латинские буквы, цифры и дефис.');
  }
  return code;
}

export function generateStaffCode(prefix: 'TCH' | 'ADM', existingCodes: Iterable<string> = []): string {
  const existing = new Set(Array.from(existingCodes, normalizeAccessCode));
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const chunks: string[] = [];
    for (let group = 0; group < 3; group += 1) {
      let chunk = '';
      for (let i = 0; i < 4; i += 1) {
        chunk += PARTICIPANT_ALPHABET[crypto.randomInt(0, PARTICIPANT_ALPHABET.length)];
      }
      chunks.push(chunk);
    }
    const code = `${prefix}-${chunks.join('-')}`;
    if (!existing.has(code)) return code;
  }
  throw new Error('Не удалось сгенерировать уникальный спецкод сотрудника');
}

function nowIso(): string {
  return new Date().toISOString();
}

function stationSeedRow(seed: (typeof STATIONS_SEED)[number], now: string): PlainRow {
  return {
    ...seed,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function directionSeedRow(seed: (typeof DIRECTIONS_SEED)[number], now: string): PlainRow {
  return {
    id: seed.id,
    slug: seed.slug,
    title: seed.title,
    description: seed.description,
    color: seed.color,
    sortOrder: seed.sortOrder,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function programSeedRow(seed: (typeof DIRECTIONS_SEED)[number]['programs'][number], now: string): PlainRow {
  return {
    ...seed,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function adminSeedRow(now: string): PlainRow {
  if (!config.adminAccessCode) {
    throw new Error(
      'В .env не задан ADMIN_ACCESS_CODE, а учётная запись администратора ещё не создана. Добавьте постоянный спецкод администратора в .env и запустите сервер снова.',
    );
  }
  const accessCode = validateStaffAccessCode(config.adminAccessCode);
  return {
    id: crypto.randomUUID(),
    accessCode,
    role: 'ADMIN',
    label: 'Администратор',
    createdBy: 'system',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

function eventSeedRow(now: string): PlainRow {
  return {
    ...EVENT_SEED,
    eventAt: now,
    nextEventAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Гарантирует наличие базового контента и администратора в архиве.
 * Используется, когда PostgreSQL недоступна при старте. Все созданные строки помечаются dirty.
 */
export function ensureBaselineInArchive(archive: ArchiveStore): { created: number; adminCreated: boolean } {
  const now = nowIso();
  let created = 0;
  let adminCreated = false;
  let changed = false;

  const ensure = (collection: CollectionName, row: PlainRow, key: string = String(row.id)) => {
    if (archive.get(collection, key)) return;
    archive.put(collection, row, { dirty: true, save: false });
    created += 1;
    changed = true;
  };

  for (const seed of STATIONS_SEED) ensure('stations', stationSeedRow(seed, now));
  for (const direction of DIRECTIONS_SEED) {
    ensure('directions', directionSeedRow(direction, now));
    for (const program of direction.programs) ensure('programs', programSeedRow(program, now));
  }
  if (!archive.get('schedule', SCHEDULE_SEED.id)) {
    ensure('schedule', { ...SCHEDULE_SEED, createdAt: now, updatedAt: now, deletedAt: null });
  }
  for (const [key, data] of Object.entries(CONTENT_BLOCKS_SEED)) {
    if (!archive.get('contentBlocks', key)) {
      ensure('contentBlocks', { key, data, createdAt: now, updatedAt: now, deletedAt: null }, key);
    }
  }
  if (!archive.get('eventSettings', EVENT_ID)) ensure('eventSettings', eventSeedRow(now));

  const admins = archive.active('users').filter((user) => user.role === 'ADMIN');
  if (admins.length === 0) {
    const row = adminSeedRow(now);
    archive.put('users', row, { dirty: true, save: false });
    adminCreated = true;
    created += 1;
    changed = true;
  }

  if (changed) archive.save();
  return { created, adminCreated };
}

/**
 * Создаёт недостающие базовые записи в PostgreSQL. Существующие записи (и правки админа)
 * никогда не перезаписываются. Коды сотрудников не изменяются.
 */
export async function ensureBaselineInDb(archive: ArchiveStore): Promise<{ created: number; adminCreated: boolean }> {
  const now = nowIso();
  let created = 0;
  let adminCreated = false;

  const exists = async (collection: CollectionName, where: Record<string, unknown>): Promise<any | null> => {
    const cfg = COLLECTIONS[collection];
    const delegate = (prisma as any)[cfg.model];
    return delegate.findUnique({ where });
  };

  const create = async (collection: CollectionName, row: PlainRow): Promise<void> => {
    const cfg = COLLECTIONS[collection];
    const delegate = (prisma as any)[cfg.model];
    const data = row as Record<string, unknown>;
    await delegate.create({ data });
    created += 1;
  };

  for (const seed of STATIONS_SEED) {
    const row = stationSeedRow(seed, now);
    if (!(await exists('stations', { id: row.id }))) await create('stations', row);
  }

  for (const direction of DIRECTIONS_SEED) {
    const drow = directionSeedRow(direction, now);
    if (!(await exists('directions', { id: drow.id }))) await create('directions', drow);
    for (const program of direction.programs) {
      const prow = programSeedRow(program, now);
      if (!(await exists('programs', { id: prow.id }))) await create('programs', prow);
    }
  }

  if (!(await exists('schedule', { id: SCHEDULE_SEED.id }))) {
    await create('schedule', { ...SCHEDULE_SEED, createdAt: now, updatedAt: now, deletedAt: null });
  }
  for (const [key, data] of Object.entries(CONTENT_BLOCKS_SEED)) {
    if (!(await exists('contentBlocks', { key }))) {
      await create('contentBlocks', { key, data, createdAt: now, updatedAt: now, deletedAt: null });
    }
  }
  if (!(await exists('eventSettings', { id: EVENT_ID }))) {
    await create('eventSettings', eventSeedRow(now));
  }

  const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (adminCount === 0) {
    const row = adminSeedRow(now);
    await create('users', row);
    adminCreated = true;
    logger.warn('Создана учётная запись администратора из ADMIN_ACCESS_CODE. Код постоянный и не будет автоматически изменён.');
  }

  // Если в архиве нет базовых записей (например, архив удалён), sync подтянет их из БД.
  if (created > 0) archive.setMeta({ dirty: true });
  return { created, adminCreated };
}

/** Приводит Prisma-ошибку к понятному сообщению для случая отсутствия миграций. */
export function describeSchemaError(error: unknown): string | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021') {
    return 'Таблицы базы данных не найдены. Выполните миграции: npm run db:deploy (предварительно настройте .env).';
  }
  return null;
}
