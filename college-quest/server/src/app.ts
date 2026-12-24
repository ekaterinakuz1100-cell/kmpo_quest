import fs from 'node:fs';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import multer from 'multer';
import { config } from './config';
import { AppError } from './ops';
import { errorPayload } from './http';
import { logger } from './logger';
import { runtime } from './state';
import { isSyncing, waitIfSyncing } from './sync';
import { getPublicContent } from './services/content';
import { participantRouter } from './routes/participant';
import { staffRouter } from './routes/staff';
import { adminRouter } from './routes/admin';

fs.mkdirSync(config.uploadDir, { recursive: true });

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });
  app.use(
    cors({
      origin: config.webOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Загруженные администратором изображения расписания.
  app.use(
    '/api/uploads',
    express.static(config.uploadDir, {
      fallthrough: true,
      index: false,
      dotfiles: 'deny',
      maxAge: '1h',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    }),
  );

  // Пока идёт merge архива и БД, бизнес-запросы ждут завершения синхронизации.
  app.use('/api', (req, _res, next) => {
    if (req.path === '/health') return next();
    waitIfSyncing()
      .then(() => next())
      .catch(next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      db: runtime.dbOnline ? 'online' : 'offline',
      dataSource: runtime.dbOnline ? 'database' : 'archive',
      lastSyncAt: runtime.lastSyncAt,
      lastSyncSource: runtime.lastSyncSource,
      lastSyncConflicts: runtime.lastSyncConflicts,
      lastCleanupAt: runtime.lastCleanupAt,
      startedAt: runtime.startedAt,
      syncInProgress: isSyncing(),
      time: new Date().toISOString(),
    });
  });

  app.get(
    '/api/content',
    (req, res, next) => {
      getPublicContent()
        .then((content) => res.json(content))
        .catch(next);
    },
  );

  app.use('/api/participant', participantRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/admin', adminRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Метод API не найден' });
  });
  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Ресурс не найден' });
  });

  // Централизованная обработка ошибок.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'FILE_TOO_LARGE', message: 'Файл больше 8 МБ' });
        return;
      }
      res.status(400).json({ error: 'UPLOAD_ERROR', message: 'Не удалось загрузить файл. Используйте поле image.' });
      return;
    }
    const syntax = error as { type?: string; status?: number };
    if (syntax?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'INVALID_JSON', message: 'Некорректный JSON в теле запроса' });
      return;
    }
    if (syntax?.type === 'entity.too.large') {
      res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'Слишком большой запрос' });
      return;
    }
    if (error instanceof AppError) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
      return;
    }
    const payload = errorPayload(error);
    logger.error('unhandled_request_error', { error });
    res.status(payload.status).json(payload.body);
  });

  return app;
}
