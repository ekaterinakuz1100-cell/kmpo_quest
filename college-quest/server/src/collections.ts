export type CollectionName =
  | 'users'
  | 'stations'
  | 'directions'
  | 'programs'
  | 'eventSettings'
  | 'schedule'
  | 'contentBlocks'
  | 'sessions'
  | 'codes'
  | 'progress'
  | 'sessionDevices'
  | 'analyticsEvents'
  | 'adminSessions';

export interface CollectionConfig {
  /** Имя delegate в Prisma Client. */
  model: string;
  fields: readonly string[];
  dateFields: readonly string[];
  /** Коды сотрудников никогда не удаляются и не обнуляются. */
  neverDelete?: boolean;
  hasDeletedAt?: boolean;
}

export type PlainRow = Record<string, any>;
export type ArchiveCollections = Record<CollectionName, Record<string, PlainRow>>;

export const COLLECTIONS: Record<CollectionName, CollectionConfig> = {
  users: {
    model: 'user',
    fields: ['id', 'accessCode', 'role', 'label', 'createdBy', 'isActive', 'createdAt', 'updatedAt'],
    dateFields: ['createdAt', 'updatedAt'],
    neverDelete: true,
    hasDeletedAt: false,
  },
  stations: {
    model: 'station',
    fields: [
      'id',
      'slug',
      'name',
      'type',
      'description',
      'sortOrder',
      'icon',
      'linkUrl',
      'qrCode',
      'codeValue',
      'codeTtlMinutes',
      'createdAt',
      'updatedAt',
      'deletedAt',
    ],
    dateFields: ['createdAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  directions: {
    model: 'direction',
    fields: ['id', 'slug', 'title', 'description', 'color', 'sortOrder', 'createdAt', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  programs: {
    model: 'program',
    fields: [
      'id',
      'directionId',
      'code',
      'title',
      'qualification',
      'extraQualification',
      'duration9',
      'budget9',
      'paid9',
      'duration11',
      'budget11',
      'paid11',
      'price',
      'sortOrder',
      'isActive',
      'createdAt',
      'updatedAt',
      'deletedAt',
    ],
    dateFields: ['createdAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  eventSettings: {
    model: 'eventSetting',
    fields: ['id', 'title', 'eventAt', 'nextEventAt', 'isActive', 'createdAt', 'updatedAt'],
    dateFields: ['eventAt', 'nextEventAt', 'createdAt', 'updatedAt'],
    hasDeletedAt: false,
  },
  schedule: {
    model: 'scheduleContent',
    fields: ['id', 'title', 'caption', 'text', 'imageUrl', 'createdAt', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  contentBlocks: {
    model: 'contentBlock',
    fields: ['key', 'data', 'createdAt', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  sessions: {
    model: 'participantSession',
    fields: ['id', 'shortCode', 'createdAt', 'expiresAt', 'eventId', 'isActive', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'expiresAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  codes: {
    model: 'code',
    fields: [
      'id',
      'code',
      'stationId',
      'createdBy',
      'createdAt',
      'expiresAt',
      'isUsed',
      'usedBySession',
      'useCount',
      'updatedAt',
      'deletedAt',
    ],
    dateFields: ['createdAt', 'expiresAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  progress: {
    model: 'participantProgress',
    fields: [
      'id',
      'sessionId',
      'stationId',
      'completedAt',
      'codeUsed',
      'method',
      'updatedAt',
      'deletedAt',
    ],
    dateFields: ['completedAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  sessionDevices: {
    model: 'sessionDevice',
    fields: ['id', 'sessionId', 'deviceId', 'createdAt', 'lastSeenAt', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'lastSeenAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  analyticsEvents: {
    model: 'analyticsEvent',
    fields: ['id', 'sessionId', 'eventType', 'stationId', 'metadata', 'createdAt', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
  adminSessions: {
    model: 'adminSession',
    fields: ['id', 'tokenHash', 'userId', 'createdAt', 'expiresAt', 'revokedAt', 'updatedAt', 'deletedAt'],
    dateFields: ['createdAt', 'expiresAt', 'revokedAt', 'updatedAt', 'deletedAt'],
    hasDeletedAt: true,
  },
};

export const COLLECTION_NAMES = Object.keys(COLLECTIONS) as CollectionName[];

/** Порядок вставки при восстановлении офлайн-данных в БД (родители раньше детей). */
export const SYNC_INSERT_ORDER: CollectionName[] = [
  'users',
  'stations',
  'directions',
  'programs',
  'eventSettings',
  'schedule',
  'contentBlocks',
  'sessions',
  'codes',
  'progress',
  'sessionDevices',
  'analyticsEvents',
  'adminSessions',
];

export function emptyCollections(): ArchiveCollections {
  return Object.fromEntries(COLLECTION_NAMES.map((name) => [name, {}])) as ArchiveCollections;
}

/** Оставляет только скалярные поля коллекции и приводит даты к ISO-строкам. */
export function toPlainRow(collection: CollectionName, row: Record<string, any>): PlainRow {
  const cfg = COLLECTIONS[collection];
  const result: PlainRow = {};
  for (const field of cfg.fields) {
    if (row[field] === undefined) continue;
    const value = row[field];
    if (value instanceof Date) result[field] = value.toISOString();
    else result[field] = value === null ? null : value;
  }
  return result;
}

/** Преобразует строку архива/API к входным данным Prisma. */
export function toDbData(collection: CollectionName, row: PlainRow, mode: 'create' | 'update' = 'create'): PlainRow {
  const cfg = COLLECTIONS[collection];
  const pkField = idFieldOf(collection);
  const result: PlainRow = {};
  for (const field of cfg.fields) {
    if (field === pkField && mode === 'update') continue;
    if (!(field in row)) continue;
    const value = row[field];
    if (cfg.dateFields.includes(field)) {
      result[field] = value === null || value === undefined || value === '' ? null : new Date(value);
    } else {
      result[field] = value;
    }
  }
  return result;
}

export function idOfRow(collection: CollectionName, row: PlainRow): string {
  return String(collection === 'contentBlocks' ? row.key : row.id);
}

/** Имя первичного ключа в Prisma-модели (у content_blocks это key, у остальных — id). */
export function idFieldOf(collection: CollectionName): 'id' | 'key' {
  return collection === 'contentBlocks' ? 'key' : 'id';
}

export function rowUpdatedAt(row: PlainRow): number {
  const value = row.updatedAt ?? row.createdAt;
  const ms = value ? new Date(value).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
}

/** Сравнение полезной нагрузки без служебных timestamp-полей. */
export function samePayload(collection: CollectionName, a: PlainRow, b: PlainRow): boolean {
  const cfg = COLLECTIONS[collection];
  for (const field of cfg.fields) {
    if (field === 'updatedAt' || field === 'createdAt') continue;
    if (JSON.stringify(a[field] ?? null) !== JSON.stringify(b[field] ?? null)) return false;
  }
  return true;
}
