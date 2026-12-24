import crypto from 'node:crypto';
import { AppError, fail, withStore } from '../ops';
import { prisma } from '../db';
import { getArchiveStore } from '../runtime-store';
import {
  COLLECTION_NAMES,
  type CollectionName,
  type PlainRow,
  rowUpdatedAt,
  toPlainRow,
} from '../collections';
import { EVENT_ID } from '../config';
import { logger } from '../logger';
import { CONTENT_BLOCKS_SEED, SCHEDULE_SEED } from '../seed-data';
import { computeSessionExpiresAt } from '../codes';

export type BlockKey = 'merch' | 'feedback';

function byOrder(a: PlainRow, b: PlainRow): number {
  return Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0);
}

function asObject(value: unknown): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, any>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function publicProgram(row: PlainRow) {
  return {
    id: row.id,
    directionId: row.directionId,
    code: row.code,
    title: row.title,
    qualification: row.qualification,
    extraQualification: row.extraQualification ?? null,
    duration9: row.duration9 ?? null,
    budget9: row.budget9 ?? null,
    paid9: row.paid9 ?? null,
    duration11: row.duration11 ?? null,
    budget11: row.budget11 ?? null,
    paid11: row.paid11 ?? null,
    price: row.price ?? null,
    sortOrder: row.sortOrder ?? 0,
    isActive: row.isActive !== false,
  };
}

function publicStation(row: PlainRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    type: row.type,
    description: row.description ?? '',
    sortOrder: row.sortOrder ?? 0,
    icon: row.icon ?? 'star',
    linkUrl: row.linkUrl ?? null,
  };
}

function contentFromRows(
  event: PlainRow,
  stations: PlainRow[],
  directions: PlainRow[],
  programs: PlainRow[],
  schedule: PlainRow | null,
  blocks: PlainRow[],
  includeInactive: boolean,
) {
  const blocksMap = new Map(blocks.filter((b) => !b.deletedAt).map((b) => [b.key, b]));
  const mergedBlock = (key: BlockKey): Record<string, any> => ({
    ...(CONTENT_BLOCKS_SEED[key] as Record<string, any>),
    ...asObject(blocksMap.get(key)?.data),
  });

  const directionList = directions
    .filter((d) => !d.deletedAt)
    .sort(byOrder)
    .map((d) => ({
      id: d.id,
      slug: d.slug,
      title: d.title,
      description: d.description ?? '',
      color: d.color ?? 'blue',
      sortOrder: d.sortOrder ?? 0,
      programs: programs
        .filter((p) => p.directionId === d.id && !p.deletedAt && (includeInactive || p.isActive !== false))
        .sort(byOrder)
        .map(publicProgram),
    }));

  const scheduleSafe: PlainRow = schedule && !schedule.deletedAt ? schedule : SCHEDULE_SEED;

  return {
    event: {
      id: event.id,
      title: event.title,
      eventAt: event.eventAt ?? null,
      nextEventAt: event.nextEventAt ?? null,
      isActive: event.isActive !== false,
      updatedAt: event.updatedAt,
    },
    stations: stations
      .filter((s) => !s.deletedAt)
      .sort(byOrder)
      .map(publicStation),
    directions: directionList,
    schedule: {
      id: scheduleSafe.id,
      title: scheduleSafe.title,
      caption: scheduleSafe.caption ?? '',
      text: scheduleSafe.text ?? '',
      imageUrl: scheduleSafe.imageUrl,
      updatedAt: scheduleSafe.updatedAt,
    },
    merch: mergedBlock('merch'),
    feedback: mergedBlock('feedback'),
  };
}

/** Публичный контент для участника. При недоступности БД собирается из архива. */
export async function getPublicContent() {
  const { data } = await withStore(
    'content.public',
    async (client) => {
      const [event, stations, directions, programs, schedule, blocks] = await Promise.all([
        client.eventSetting.findUnique({ where: { id: EVENT_ID } }),
        client.station.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.direction.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.program.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.scheduleContent.findUnique({ where: { id: SCHEDULE_SEED.id } }),
        client.contentBlock.findMany({ where: { deletedAt: null, key: { in: ['merch', 'feedback'] } } }),
      ]);
      if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      const archive = getArchiveStore();
      archive.mirrorMany('stations', stations);
      archive.mirrorMany('directions', directions);
      archive.mirrorMany('programs', programs);
      if (schedule) archive.mirrorMany('schedule', [schedule]);
      archive.mirrorMany('contentBlocks', blocks);
      archive.mirrorMany('eventSettings', [event]);
      return {
        event: toPlainRow('eventSettings', event),
        stations: stations.map((s) => toPlainRow('stations', s)),
        directions: directions.map((d) => toPlainRow('directions', d)),
        programs: programs.map((p) => toPlainRow('programs', p)),
        schedule: schedule ? toPlainRow('schedule', schedule) : null,
        blocks: blocks.map((b) => toPlainRow('contentBlocks', b)),
      };
    },
    () => {
      const archive = getArchiveStore();
      const event = archive.get('eventSettings', EVENT_ID);
      if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      return {
        event: toPlainRow('eventSettings', event),
        stations: archive.active('stations').map((s) => toPlainRow('stations', s)),
        directions: archive.active('directions').map((d) => toPlainRow('directions', d)),
        programs: archive.active('programs').map((p) => toPlainRow('programs', p)),
        schedule: archive.get('schedule', SCHEDULE_SEED.id),
        blocks: archive.active('contentBlocks'),
      };
    },
  );
  return contentFromRows(data.event, data.stations, data.directions, data.programs, data.schedule, data.blocks, false);
}

/** Полный контент для админки: включает неактивные программы. */
export async function getAdminContent() {
  const { data } = await withStore(
    'content.admin',
    async (client) => {
      const [event, stations, directions, programs, schedule, blocks] = await Promise.all([
        client.eventSetting.findUnique({ where: { id: EVENT_ID } }),
        client.station.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.direction.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.program.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.scheduleContent.findUnique({ where: { id: SCHEDULE_SEED.id } }),
        client.contentBlock.findMany({ where: { deletedAt: null, key: { in: ['merch', 'feedback'] } } }),
      ]);
      if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      const archive = getArchiveStore();
      archive.mirrorMany('stations', stations);
      archive.mirrorMany('directions', directions);
      archive.mirrorMany('programs', programs);
      if (schedule) archive.mirrorMany('schedule', [schedule]);
      archive.mirrorMany('contentBlocks', blocks);
      archive.mirrorMany('eventSettings', [event]);
      return {
        event: toPlainRow('eventSettings', event),
        stations: stations.map((s) => toPlainRow('stations', s)),
        directions: directions.map((d) => toPlainRow('directions', d)),
        programs: programs.map((p) => toPlainRow('programs', p)),
        schedule: schedule ? toPlainRow('schedule', schedule) : null,
        blocks: blocks.map((b) => toPlainRow('contentBlocks', b)),
      };
    },
    () => {
      const archive = getArchiveStore();
      const event = archive.get('eventSettings', EVENT_ID);
      if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      return {
        event: toPlainRow('eventSettings', event),
        stations: archive.active('stations').map((s) => toPlainRow('stations', s)),
        directions: archive.active('directions').map((d) => toPlainRow('directions', d)),
        programs: archive.active('programs').map((p) => toPlainRow('programs', p)),
        schedule: archive.get('schedule', SCHEDULE_SEED.id),
        blocks: archive.active('contentBlocks'),
      };
    },
  );
  return contentFromRows(data.event, data.stations, data.directions, data.programs, data.schedule, data.blocks, true);
}

export async function getEventSetting(): Promise<PlainRow> {
  const { data } = await withStore(
    'event.read',
    async (client) => {
      const event = await client.eventSetting.findUnique({ where: { id: EVENT_ID } });
      if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      getArchiveStore().mirrorMany('eventSettings', [event]);
      return toPlainRow('eventSettings', event);
    },
    () => {
      const event = getArchiveStore().get('eventSettings', EVENT_ID);
      if (!event) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      return toPlainRow('eventSettings', event);
    },
  );
  return data;
}

export async function updateSchedule(input: { title: string; caption: string; text: string; imageUrl: string }) {
  const now = new Date().toISOString();
  const { data } = await withStore(
    'content.schedule.update',
    async (client) => {
      const row = await client.scheduleContent.upsert({
        where: { id: SCHEDULE_SEED.id },
        create: { id: SCHEDULE_SEED.id, ...input },
        update: { ...input, deletedAt: null },
      });
      const plain = toPlainRow('schedule', row);
      getArchiveStore().mirrorMany('schedule', [plain]);
      return plain;
    },
    () => {
      const archive = getArchiveStore();
      const existing = archive.get('schedule', SCHEDULE_SEED.id);
      const row: PlainRow = {
        id: SCHEDULE_SEED.id,
        ...input,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
      };
      return archive.put('schedule', row, { dirty: true });
    },
  );
  return data;
}

const ALLOWED_BLOCKS: BlockKey[] = ['merch', 'feedback'];

export async function updateContentBlock(key: string, input: Record<string, unknown>) {
  if (!ALLOWED_BLOCKS.includes(key as BlockKey)) fail(400, 'INVALID_BLOCK', 'Неизвестный блок контента');
  const blockKey = key as BlockKey;
  const now = new Date().toISOString();
  const { data } = await withStore(
    `content.block.${blockKey}`,
    async (client) => {
      const row = await client.contentBlock.upsert({
        where: { key: blockKey },
        create: { key: blockKey, data: input as any },
        update: { data: input as any, deletedAt: null },
      });
      const plain = toPlainRow('contentBlocks', row);
      getArchiveStore().mirrorMany('contentBlocks', [plain]);
      return plain;
    },
    () => {
      const archive = getArchiveStore();
      const existing = archive.get('contentBlocks', blockKey);
      const row: PlainRow = {
        key: blockKey,
        data: input,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
      };
      return archive.put('contentBlocks', row, { dirty: true });
    },
  );
  return data;
}

export async function updateDirection(id: string, input: { title: string; description: string }) {
  const now = new Date().toISOString();
  const { data } = await withStore(
    'content.direction.update',
    async (client) => {
      const existing = await client.direction.findUnique({ where: { id } });
      if (!existing || existing.deletedAt) fail(404, 'DIRECTION_NOT_FOUND', 'Направление не найдено');
      const row = await client.direction.update({ where: { id }, data: input });
      const plain = toPlainRow('directions', row);
      getArchiveStore().mirrorMany('directions', [plain]);
      return plain;
    },
    () => {
      const archive = getArchiveStore();
      const existing = archive.get('directions', id);
      if (!existing || existing.deletedAt) fail(404, 'DIRECTION_NOT_FOUND', 'Направление не найдено');
      return archive.put('directions', { ...existing, ...input, updatedAt: now }, { dirty: true });
    },
  );
  return data;
}

export interface ProgramInput {
  directionId: string;
  code: string;
  title: string;
  qualification: string;
  extraQualification: string | null;
  duration9: string | null;
  budget9: number | null;
  paid9: number | null;
  duration11: string | null;
  budget11: number | null;
  paid11: number | null;
  price: number | null;
  sortOrder: number;
  isActive: boolean;
}

export async function createProgram(input: ProgramInput) {
  const now = new Date().toISOString();
  const { data } = await withStore(
    'content.program.create',
    async (client) => {
      const direction = await client.direction.findUnique({ where: { id: input.directionId } });
      if (!direction || direction.deletedAt) fail(400, 'DIRECTION_NOT_FOUND', 'Направление не найдено');
      const row = await client.program.create({ data: { ...input } });
      const plain = toPlainRow('programs', row);
      getArchiveStore().mirrorMany('programs', [plain]);
      return plain;
    },
    () => {
      const archive = getArchiveStore();
      const direction = archive.get('directions', input.directionId);
      if (!direction || direction.deletedAt) fail(400, 'DIRECTION_NOT_FOUND', 'Направление не найдено');
      const row: PlainRow = {
        id: crypto.randomUUID(),
        ...input,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      return archive.put('programs', row, { dirty: true });
    },
  );
  return data;
}

export async function updateProgram(id: string, input: ProgramInput) {
  const now = new Date().toISOString();
  const { data } = await withStore(
    'content.program.update',
    async (client) => {
      const existing = await client.program.findUnique({ where: { id } });
      if (!existing || existing.deletedAt) fail(404, 'PROGRAM_NOT_FOUND', 'Программа не найдена');
      const direction = await client.direction.findUnique({ where: { id: input.directionId } });
      if (!direction || direction.deletedAt) fail(400, 'DIRECTION_NOT_FOUND', 'Направление не найдено');
      const row = await client.program.update({ where: { id }, data: { ...input } });
      const plain = toPlainRow('programs', row);
      getArchiveStore().mirrorMany('programs', [plain]);
      return plain;
    },
    () => {
      const archive = getArchiveStore();
      const existing = archive.get('programs', id);
      if (!existing || existing.deletedAt) fail(404, 'PROGRAM_NOT_FOUND', 'Программа не найдена');
      const direction = archive.get('directions', input.directionId);
      if (!direction || direction.deletedAt) fail(400, 'DIRECTION_NOT_FOUND', 'Направление не найдено');
      return archive.put('programs', { ...existing, ...input, updatedAt: now }, { dirty: true });
    },
  );
  return data;
}

export async function deleteProgram(id: string) {
  const now = new Date().toISOString();
  const { data } = await withStore(
    'content.program.delete',
    async (client) => {
      const existing = await client.program.findUnique({ where: { id } });
      if (!existing || existing.deletedAt) fail(404, 'PROGRAM_NOT_FOUND', 'Программа не найдена');
      const row = await client.program.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false },
      });
      const plain = toPlainRow('programs', row);
      getArchiveStore().mirrorMany('programs', [plain]);
      return plain;
    },
    () => {
      const archive = getArchiveStore();
      const existing = archive.get('programs', id);
      if (!existing || existing.deletedAt) fail(404, 'PROGRAM_NOT_FOUND', 'Программа не найдена');
      return archive.put('programs', { ...existing, deletedAt: now, isActive: false, updatedAt: now }, { dirty: true });
    },
  );
  return data;
}

export interface EventUpdateInput {
  title: string;
  eventAt: string | null;
  nextEventAt: string | null;
  isActive: boolean;
}

export async function updateEventSetting(input: EventUpdateInput) {
  const now = new Date();
  const nowIso = now.toISOString();
  const nextEventDate = input.nextEventAt ? new Date(input.nextEventAt) : null;
  if (nextEventDate && Number.isNaN(nextEventDate.getTime())) {
    fail(400, 'INVALID_DATE', 'Некорректная дата следующего мероприятия');
  }
  if (nextEventDate && nextEventDate.getTime() <= now.getTime()) {
    fail(400, 'INVALID_DATE', 'Дата следующего мероприятия должна быть в будущем');
  }
  const { data } = await withStore(
    'event.update',
    async (client) => {
      const result = await client.$transaction(async (tx) => {
        const event = await tx.eventSetting.update({
          where: { id: EVENT_ID },
          data: {
            title: input.title,
            eventAt: input.eventAt ? new Date(input.eventAt) : null,
            nextEventAt: nextEventDate,
            isActive: input.isActive,
          },
        });
        const sessions = await tx.participantSession.findMany({ where: { deletedAt: null } });
        const updatedSessions: PlainRow[] = [];
        for (const session of sessions) {
          const expiresAt = computeSessionExpiresAt(session.createdAt, nextEventDate);
          const updated = await tx.participantSession.update({
            where: { id: session.id },
            data: { expiresAt },
          });
          updatedSessions.push(toPlainRow('sessions', updated));
        }
        return { event: toPlainRow('eventSettings', event), updatedSessions };
      });
      const archive = getArchiveStore();
      archive.mirrorMany('eventSettings', [result.event]);
      archive.mirrorMany('sessions', result.updatedSessions);
      return { ...result, updatedSessionCount: result.updatedSessions.length };
    },
    () => {
      const archive = getArchiveStore();
      const existingEvent = archive.get('eventSettings', EVENT_ID);
      if (!existingEvent) fail(500, 'EVENT_NOT_CONFIGURED', 'Настройки мероприятия не найдены');
      const event: PlainRow = {
        ...existingEvent,
        title: input.title,
        eventAt: input.eventAt,
        nextEventAt: input.nextEventAt,
        isActive: input.isActive,
        updatedAt: nowIso,
      };
      archive.put('eventSettings', event, { dirty: true, save: false });
      let updatedSessionCount = 0;
      for (const session of archive.active('sessions')) {
        const expiresAt = computeSessionExpiresAt(new Date(session.createdAt), nextEventDate);
        archive.put(
          'sessions',
          { ...session, expiresAt: expiresAt.toISOString(), updatedAt: nowIso },
          { dirty: true, save: false },
        );
        updatedSessionCount += 1;
      }
      archive.save();
      return { event, updatedSessions: [], updatedSessionCount };
    },
  );
  return data;
}
