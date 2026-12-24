import { Router } from 'express';
import { COOKIE_SESSION } from '../config';
import {
  asyncHandler,
  clearCookieOptions,
  clientIp,
  cookieOptions,
  getParticipantCode,
} from '../http';
import { fail } from '../ops';
import { sessionLoginLimiter } from '../rate-limit';
import {
  buildParticipantState,
  completeLinkStation,
  completeStationByCode,
  createOrResumeSession,
  normalizeDeviceId,
  recordAppOpen,
  resolveSessionByCode,
  resumeSessionByCode,
  type SessionRow,
} from '../services/participant';
import { normalizeSessionCodeInput } from '../codes';

export const participantRouter = Router();

function deviceFrom(req: any): unknown {
  return req.header('x-device-id') || req.body?.deviceId;
}

async function requireParticipantSession(req: any): Promise<SessionRow> {
  const code = getParticipantCode(req);
  if (!code) {
    fail(401, 'SESSION_REQUIRED', 'Сначала откройте приложение — код сессии создастся автоматически.');
  }
  const session = await resolveSessionByCode(code);
  if (!session) {
    fail(401, 'SESSION_INVALID', 'Код сессии недействителен. Обновите страницу, чтобы получить новый код.');
  }
  return session;
}

function setSessionCookie(res: any, session: SessionRow): void {
  const maxAge = new Date(session.expiresAt).getTime() - Date.now();
  res.cookie(COOKIE_SESSION, session.shortCode, cookieOptions(maxAge));
}

participantRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const code = getParticipantCode(req);
    if (!code) fail(404, 'NO_SESSION', 'Сессия ещё не создана');
    const session = await resolveSessionByCode(code);
    if (!session) {
      res.clearCookie(COOKIE_SESSION, clearCookieOptions());
      fail(404, 'SESSION_INVALID', 'Код сессии недействителен или истёк');
    }
    const state = await buildParticipantState(session);
    res.json(state);
  }),
);

participantRouter.post(
  '/session',
  asyncHandler(async (req, res) => {
    const existingCode = getParticipantCode(req);
    const { session, created } = await createOrResumeSession(existingCode, deviceFrom(req));
    setSessionCookie(res, session);
    const state = await buildParticipantState(session);
    res.status(created ? 201 : 200).json({ ...state, created });
  }),
);

participantRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const ip = clientIp(req);
    const key = `session:${ip}`;
    const limit = sessionLoginLimiter.check(key);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      fail(429, 'RATE_LIMITED', `Слишком много попыток. Попробуйте через ${limit.retryAfterSeconds} сек.`, {
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    const normalized = normalizeSessionCodeInput(req.body?.code);
    // Единый ответ для несуществующего и истёкшего кода — не раскрываем, какой именно код был введён.
    const resumed = normalized ? await resumeSessionByCode(normalized, deviceFrom(req)) : null;
    if (!resumed) {
      const failure = sessionLoginLimiter.recordFailure(key);
      if (failure.blocked) {
        res.setHeader('Retry-After', String(failure.retryAfterSeconds));
        fail(
          429,
          'RATE_LIMITED',
          `Слишком много попыток. Вход по кодам сессий заблокирован на ${Math.ceil(failure.retryAfterSeconds / 60)} мин.`,
          { retryAfterSeconds: failure.retryAfterSeconds },
        );
      }
      fail(401, 'INVALID_SESSION', 'Код недействителен', { attemptsRemaining: failure.remaining });
    }

    sessionLoginLimiter.recordSuccess(key);
    setSessionCookie(res, resumed.session);
    const state = await buildParticipantState(resumed.session);
    res.json(state);
  }),
);

participantRouter.post(
  '/app-open',
  asyncHandler(async (req, res) => {
    let sessionId: string | null = null;
    const code = getParticipantCode(req);
    if (code) {
      try {
        const session = await resolveSessionByCode(code);
        sessionId = session?.id ?? null;
      } catch {
        sessionId = null;
      }
    }
    await recordAppOpen(sessionId);
    res.status(204).end();
  }),
);

participantRouter.post(
  '/complete',
  asyncHandler(async (req, res) => {
    const session = await requireParticipantSession(req);
    const result = await completeStationByCode(session, req.body?.code, req.body?.method);
    const state = await buildParticipantState(session);
    res.json({
      success: true,
      alreadyCompleted: result.alreadyCompleted,
      stationId: result.stationId,
      stationName: result.stationName,
      state,
    });
  }),
);

participantRouter.post(
  '/complete-link',
  asyncHandler(async (req, res) => {
    const session = await requireParticipantSession(req);
    const result = await completeLinkStation(session, req.body?.slug);
    const state = await buildParticipantState(session);
    res.json({
      success: true,
      alreadyCompleted: result.alreadyCompleted,
      stationId: result.stationId,
      stationName: result.stationName,
      linkUrl: result.linkUrl,
      state,
    });
  }),
);
