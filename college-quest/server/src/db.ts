import { Prisma, PrismaClient } from '@prisma/client';
import { ensureDatabaseEnv } from './config';
import { logger } from './logger';

ensureDatabaseEnv();

export const prisma = new PrismaClient({
  errorFormat: 'minimal',
});

const CONNECTIVITY_CODES = new Set([
  'P1000', // authentication failed — БД фактически недоступна для приложения
  'P1001',
  'P1002',
  'P1003',
  'P1008',
  'P1010',
  'P1011',
  'P1017',
  'P2024',
]);

/** Ошибка доступности PostgreSQL (а не ошибка валидации/уникальности запроса). */
export function isConnectivityError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  if (error instanceof Prisma.PrismaClientRustPanicError) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (CONNECTIVITY_CODES.has(error.code)) return true;
  }
  const candidate = error as { code?: string; message?: string; name?: string };
  if (candidate.code && CONNECTIVITY_CODES.has(candidate.code)) return true;
  if (candidate.name === 'PrismaClientInitializationError') return true;
  const message = String(candidate.message || '');
  return [
    "Can't reach database server",
    'Connection terminated',
    'connection refused',
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'Timed out fetching a new connection',
    'Server has closed the connection',
    'the database system is starting up',
    'the database system is shutting down',
  ].some((fragment) => message.includes(fragment));
}

export async function pingDb(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (error) {
    if (!isConnectivityError(error)) {
      logger.warn('Проверка БД вернула неожиданную ошибку', { error });
    }
    return false;
  }
}
