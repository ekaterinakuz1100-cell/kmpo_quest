import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

export const serverRoot = path.resolve(__dirname, '..');
export const repoRoot = path.resolve(serverRoot, '..');

// Единственный источник настроек — .env в корне проекта (или server/.env).
for (const envPath of [path.join(repoRoot, '.env'), path.join(serverRoot, '.env')]) {
  if (fs.existsSync(envPath)) dotenv.config({ path: envPath, override: false });
}

/** Собирает строку подключения из PG*-переменных, если DATABASE_URL не задан. */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL && env.DATABASE_URL.trim()) return env.DATABASE_URL.trim();

  const host = env.PGHOST?.trim();
  const database = env.PGDATABASE?.trim();
  const user = env.PGUSER?.trim() || 'postgres';
  if (!host || !database) {
    throw new Error(
      'Не задано подключение к PostgreSQL. Укажите DATABASE_URL или PGHOST+PGPORT+PGUSER+PGPASSWORD+PGDATABASE в .env',
    );
  }
  const port = env.PGPORT?.trim() || '5432';
  const password = env.PGPASSWORD ?? '';
  const auth = `${encodeURIComponent(user)}${password ? `:${encodeURIComponent(password)}` : ''}`;
  return `postgresql://${auth}@${host}:${port}/${encodeURIComponent(database)}?schema=public&connect_timeout=5`;
}

function absoluteFromServer(value: string | undefined, fallback: string): string {
  const raw = value && value.trim() ? value.trim() : fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(serverRoot, raw);
}

function intEnv(name: string, fallback: number, min = 0): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function boolEnv(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === 'true' || value === '1' || value === 'yes') return true;
  if (value === 'false' || value === '0' || value === 'no') return false;
  return fallback;
}

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: intEnv('PORT', 4000, 1),
  webOrigin: process.env.WEB_ORIGIN?.trim() || 'http://localhost:3000',
  adminAccessCode: (process.env.ADMIN_ACCESS_CODE || '').trim().toUpperCase(),
  adminSessionTtlHours: intEnv('ADMIN_SESSION_TTL_HOURS', 12, 1),
  cookieSecure: boolEnv('COOKIE_SECURE', false),
  loginMaxAttempts: intEnv('LOGIN_MAX_ATTEMPTS', 5, 1),
  loginWindowMinutes: intEnv('LOGIN_WINDOW_MINUTES', 10, 1),
  loginBlockMinutes: intEnv('LOGIN_BLOCK_MINUTES', 15, 1),
  syncIntervalSeconds: intEnv('SYNC_INTERVAL_SECONDS', 15, 3),
  cleanupCron: process.env.CLEANUP_CRON?.trim() || '* * * * *',
  tombstoneRetentionDays: intEnv('TOMBSTONE_RETENTION_DAYS', 30, 1),
  trustProxy: boolEnv('TRUST_PROXY', false),
  archivePath: absoluteFromServer(process.env.ARCHIVE_PATH, './data/archive.json'),
  uploadDir: absoluteFromServer(process.env.UPLOAD_DIR, './uploads'),
  logDir: absoluteFromServer(process.env.LOG_DIR, './logs'),
  maxUploadBytes: 8 * 1024 * 1024,
} as const;

/**
 * Prisma читает DATABASE_URL из process.env. Если в .env заданы только PG*-переменные,
 * собираем строку здесь — до первого обращения к Prisma.
 */
export function ensureDatabaseEnv(): void {
  process.env.DATABASE_URL = resolveDatabaseUrl(process.env);
}

export const COOKIE_SESSION = 'cq_session';
export const COOKIE_STAFF = 'cq_staff';
export const EVENT_ID = 'event-current';
export const STATION_CODE_TTL_MINUTES = 30;
export const SESSION_TTL_DAYS = 14;
export const NEXT_EVENT_CUTOFF_HOURS = 12;
export const PARTICIPANT_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const SESSION_CODE_REGEX = /^S[A-HJ-NP-Z2-9]{7}$/;
export const STATION_CODE_REGEX = /^\d{6}$/;
export const STAFF_CODE_MIN_LENGTH = 10;
