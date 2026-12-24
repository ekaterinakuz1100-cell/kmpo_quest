import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { config, COOKIE_SESSION, COOKIE_STAFF } from './config';
import { AppError, fail } from './ops';
import { authenticateStaffToken, type StaffPrincipal } from './services/staff';

export type AsyncRoute = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/** Оборачивает async-обработчик, передавая ошибки в централизованный error middleware. */
export function asyncHandler(handler: AsyncRoute): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

export function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function cookieOptions(maxAgeMs: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.cookieSecure,
    path: '/',
    maxAge: Math.max(0, maxAgeMs),
  };
}

export function clearCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.cookieSecure,
    path: '/',
  };
}

export function getParticipantCode(req: Request): string {
  const header = req.header('x-session-code');
  const fromHeader = header ? header.trim() : '';
  const fromCookie = typeof req.cookies?.[COOKIE_SESSION] === 'string' ? req.cookies[COOKIE_SESSION] : '';
  // Заголовок удобен для API-клиентов и тестов; в браузере используется httpOnly cookie.
  return fromHeader || fromCookie || '';
}

export function getStaffToken(req: Request): string {
  const header = req.header('authorization');
  if (header?.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  const cookie = req.cookies?.[COOKIE_STAFF];
  return typeof cookie === 'string' ? cookie : '';
}

export function publicStaff(user: StaffPrincipal | Record<string, any>) {
  return {
    id: user.id,
    role: user.role,
    label: user.label ?? null,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

/** Проверяет cookie/заголовок сессии сотрудника; при успехе кладёт сотрудника в res.locals.staff. */
export function requireStaff(roles?: Array<'TEACHER' | 'ADMIN'>): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    const token = getStaffToken(req);
    const principal = await authenticateStaffToken(token);
    if (!principal) {
      fail(401, 'STAFF_AUTH_REQUIRED', 'Требуется вход в панель по специальному коду');
    }
    if (roles && !roles.includes(principal.user.role)) {
      fail(403, 'FORBIDDEN', 'Недостаточно прав для этого действия');
    }
    res.locals.staff = principal.user;
    res.locals.staffSessionId = principal.sessionId;
    next();
  });
}

export function staffFrom(res: Response): StaffPrincipal {
  const staff = res.locals.staff as StaffPrincipal | undefined;
  if (!staff) fail(401, 'STAFF_AUTH_REQUIRED', 'Требуется вход в панель по специальному коду');
  return staff;
}

export function errorPayload(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: { error: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
    };
  }
  return {
    status: 500,
    body: { error: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера. Попробуйте ещё раз.' },
  };
}

/** Валидация строк из тела запроса. */
export function requireString(value: unknown, field: string, max = 500, min = 1): string {
  if (typeof value !== 'string') fail(400, 'VALIDATION_ERROR', `Поле «${field}» должно быть строкой`);
  const trimmed = value.trim();
  if (trimmed.length < min) fail(400, 'VALIDATION_ERROR', `Заполните поле «${field}»`);
  if (trimmed.length > max) fail(400, 'VALIDATION_ERROR', `Поле «${field}» длиннее ${max} символов`);
  return trimmed;
}

export function optionalString(value: unknown, field: string, max = 500): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') fail(400, 'VALIDATION_ERROR', `Поле «${field}» должно быть строкой`);
  if (value.length > max) fail(400, 'VALIDATION_ERROR', `Поле «${field}» длиннее ${max} символов`);
  return value.trim();
}

export function optionalNumber(value: unknown, field: string, max = 1_000_000): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number < 0 || number > max) {
    fail(400, 'VALIDATION_ERROR', `Поле «${field}» должно быть неотрицательным числом`);
  }
  return Math.round(number);
}

export function optionalInt(value: unknown, field: string, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) fail(400, 'VALIDATION_ERROR', `Поле «${field}» должно быть числом`);
  return Math.trunc(number);
}
