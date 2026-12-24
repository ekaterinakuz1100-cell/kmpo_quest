import { Router } from 'express';
import { COOKIE_STAFF } from '../config';
import {
  asyncHandler,
  clearCookieOptions,
  clientIp,
  cookieOptions,
  getStaffToken,
  publicStaff,
  requireStaff,
  staffFrom,
} from '../http';
import { fail } from '../ops';
import { staffLoginLimiter } from '../rate-limit';
import { createStationCode, listMyStationCodes, makeQrDataUrl } from '../services/codes';
import { getDashboardStats } from '../services/analytics';
import { getPublicContent } from '../services/content';
import {
  buildParticipantState,
  resolveSessionByCode,
} from '../services/participant';
import {
  createStaffSession,
  findActiveStaffByAccessCode,
  revokeStaffSessionByToken,
} from '../services/staff';
import { normalizeAccessCode } from '../baseline';

export const staffRouter = Router();

staffRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const ip = clientIp(req);
    const key = `staff:${ip}`;
    const limit = staffLoginLimiter.check(key);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      fail(429, 'RATE_LIMITED', `Слишком много попыток. Попробуйте через ${limit.retryAfterSeconds} сек.`, {
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    const code = normalizeAccessCode(typeof req.body?.code === 'string' ? req.body.code : '');
    const user = code.length >= 4 ? await findActiveStaffByAccessCode(code) : null;
    if (!user) {
      const failure = staffLoginLimiter.recordFailure(key);
      if (failure.blocked) {
        res.setHeader('Retry-After', String(failure.retryAfterSeconds));
        fail(
          429,
          'RATE_LIMITED',
          `Слишком много попыток. Вход в панель заблокирован на ${Math.ceil(failure.retryAfterSeconds / 60)} мин.`,
          { retryAfterSeconds: failure.retryAfterSeconds },
        );
      }
      fail(401, 'INVALID_STAFF_CODE', 'Спецкод не подходит или доступ отозван', {
        attemptsRemaining: failure.remaining,
      });
    }

    staffLoginLimiter.recordSuccess(key);
    const session = await createStaffSession(user);
    const maxAge = new Date(session.expiresAt).getTime() - Date.now();
    res.cookie(COOKIE_STAFF, session.token, cookieOptions(maxAge));
    res.json({ user: publicStaff(user), expiresAt: session.expiresAt });
  }),
);

staffRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = getStaffToken(req);
    if (token) await revokeStaffSessionByToken(token);
    res.clearCookie(COOKIE_STAFF, clearCookieOptions());
    res.json({ ok: true });
  }),
);

// Всё ниже доступно только после входа по спецкоду.
staffRouter.use(requireStaff());

staffRouter.get(
  '/me',
  asyncHandler(async (_req, res) => {
    res.json({ user: publicStaff(staffFrom(res)) });
  }),
);

staffRouter.get(
  '/stations',
  asyncHandler(async (_req, res) => {
    const content = await getPublicContent();
    res.json({ stations: content.stations, event: content.event });
  }),
);

staffRouter.get(
  '/codes',
  asyncHandler(async (_req, res) => {
    const staff = staffFrom(res);
    const codes = await listMyStationCodes(staff.id);
    const withQr = await Promise.all(
      codes.map(async (code) => ({ ...code, qrDataUrl: await makeQrDataUrl(String(code.code)) })),
    );
    res.json({ codes: withQr, ttlMinutes: 30 });
  }),
);

staffRouter.post(
  '/codes',
  asyncHandler(async (req, res) => {
    const staff = staffFrom(res);
    const created = await createStationCode(staff.id, String(req.body?.stationId ?? ''));
    res.status(201).json(created);
  }),
);

staffRouter.get(
  '/participants/:code',
  asyncHandler(async (req, res) => {
    const session = await resolveSessionByCode(req.params.code);
    if (!session) fail(404, 'INVALID_SESSION', 'Код недействителен');
    const state = await buildParticipantState(session);
    res.json(state);
  }),
);

staffRouter.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    res.json(await getDashboardStats());
  }),
);
