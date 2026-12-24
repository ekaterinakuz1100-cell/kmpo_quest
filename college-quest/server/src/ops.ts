import type { PrismaClient } from '@prisma/client';
import { isConnectivityError, prisma } from './db';
import { logger } from './logger';
import { runtime } from './state';
import { recordDatabaseFailure } from './sync';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function fail(status: number, code: string, message: string, details?: Record<string, unknown>): never {
  throw new AppError(status, code, message, details);
}

/**
 * Выполняет операцию с PostgreSQL, а при потере соединения повторяет её через архив.
 * Ошибки валидации/уникальности не подменяются архивом и пробрасываются вызывающему.
 */
export async function withStore<T>(
  operation: string,
  dbFn: (client: PrismaClient) => Promise<T>,
  archiveFn: () => T | Promise<T>,
): Promise<{ data: T; source: 'database' | 'archive' }> {
  if (runtime.dbOnline) {
    try {
      const data = await dbFn(prisma);
      return { data, source: 'database' };
    } catch (error) {
      if (!isConnectivityError(error)) throw error;
      recordDatabaseFailure(error, operation);
      logger.warn('operation_switched_to_archive', {
        operation,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const data = await archiveFn();
  return { data, source: 'archive' };
}

/** Бросает ошибку, если операция должна работать только при включённом мероприятии. */
export function assertEventActive(isActive: boolean): void {
  if (!isActive) {
    fail(423, 'EVENT_INACTIVE', 'Мероприятие сейчас не активно. Получение и ввод кодов приостановлены.');
  }
}
