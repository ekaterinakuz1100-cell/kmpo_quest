import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config';
import {
  asyncHandler,
  optionalInt,
  optionalNumber,
  optionalString,
  requireStaff,
  requireString,
  staffFrom,
} from '../http';
import { fail } from '../ops';
import {
  buildExcelWorkbook,
  getAnalyticsSnapshot,
} from '../services/analytics';
import {
  createProgram,
  deleteProgram,
  getAdminContent,
  updateContentBlock,
  updateDirection,
  updateEventSetting,
  updateProgram,
  updateSchedule,
  type ProgramInput,
} from '../services/content';
import {
  createTeacher,
  listStaffUsers,
  setTeacherActive,
  updateTeacherLabel,
} from '../services/staff';
import { logger } from '../logger';
import { runtime } from '../state';
import { syncNow } from '../sync';

export const adminRouter = Router();
adminRouter.use(requireStaff(['ADMIN']));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

function detectImageExtension(buffer: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function parseProgramBody(body: any): ProgramInput {
  const extraRaw = optionalString(body?.extraQualification, 'Рабочая профессия', 1000);
  const duration9 = optionalString(body?.duration9, 'Срок после 9 класса', 120);
  const duration11 = optionalString(body?.duration11, 'Срок после 11 класса', 120);
  return {
    directionId: requireString(body?.directionId, 'Направление', 100),
    code: requireString(body?.code, 'Код специальности', 32),
    title: requireString(body?.title, 'Название программы', 400),
    qualification: requireString(body?.qualification, 'Квалификация', 400),
    extraQualification: extraRaw || null,
    duration9: duration9 || null,
    budget9: optionalNumber(body?.budget9, 'Бюджет после 9 класса'),
    paid9: optionalNumber(body?.paid9, 'Платные места после 9 класса'),
    duration11: duration11 || null,
    budget11: optionalNumber(body?.budget11, 'Бюджет после 11 класса'),
    paid11: optionalNumber(body?.paid11, 'Платные места после 11 класса'),
    price: optionalNumber(body?.price, 'Стоимость', 100_000_000),
    sortOrder: optionalInt(body?.sortOrder, 'Порядок', 0),
    isActive: body?.isActive !== false,
  };
}

adminRouter.get(
  '/staff',
  asyncHandler(async (_req, res) => {
    const users = await listStaffUsers();
    res.json({
      users: users.map((user) => ({
        id: user.id,
        accessCode: user.accessCode,
        role: user.role,
        label: user.label ?? null,
        isActive: user.isActive,
        createdBy: user.createdBy ?? null,
        createdAt: user.createdAt,
      })),
    });
  }),
);

adminRouter.post(
  '/staff',
  asyncHandler(async (req, res) => {
    const actor = staffFrom(res);
    const label = optionalString(req.body?.label, 'Подпись', 120);
    const created = await createTeacher({ label: label || null }, actor.id);
    logger.info('teacher_created', { teacherId: created.id, actorId: actor.id });
    res.status(201).json({
      user: {
        id: created.id,
        accessCode: created.accessCode,
        role: created.role,
        label: created.label ?? null,
        isActive: created.isActive,
        createdAt: created.createdAt,
      },
    });
  }),
);

adminRouter.patch(
  '/staff/:id',
  asyncHandler(async (req, res) => {
    const actor = staffFrom(res);
    const id = String(req.params.id);
    const body = req.body ?? {};
    if (Object.prototype.hasOwnProperty.call(body, 'accessCode')) {
      fail(400, 'ACCESS_CODE_IMMUTABLE', 'Спецкоды сотрудников постоянные: изменить или обнулить их нельзя');
    }
    let updated: any = null;
    if (Object.prototype.hasOwnProperty.call(body, 'isActive')) {
      if (typeof body.isActive !== 'boolean') {
        fail(400, 'VALIDATION_ERROR', 'Поле isActive должно быть логическим значением');
      }
      updated = await setTeacherActive(id, body.isActive, actor.id);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'label')) {
      if (body.label !== null && typeof body.label !== 'string') {
        fail(400, 'VALIDATION_ERROR', 'Подпись должна быть строкой или null');
      }
      const label = body.label === null ? null : String(body.label).trim().slice(0, 120) || null;
      updated = await updateTeacherLabel(id, label);
    }
    if (!updated) fail(400, 'NOTHING_TO_UPDATE', 'Не передано ни одного поля для изменения');
    res.json({
      user: {
        id: updated.id,
        accessCode: updated.accessCode,
        role: updated.role,
        label: updated.label ?? null,
        isActive: updated.isActive,
        createdAt: updated.createdAt,
      },
    });
  }),
);

adminRouter.get(
  '/content',
  asyncHandler(async (_req, res) => {
    res.json(await getAdminContent());
  }),
);

adminRouter.put(
  '/directions/:id',
  asyncHandler(async (req, res) => {
    const updated = await updateDirection(String(req.params.id), {
      title: requireString(req.body?.title, 'Название направления', 200),
      description: requireString(req.body?.description, 'Описание направления', 2500),
    });
    res.json({ direction: updated });
  }),
);

adminRouter.post(
  '/programs',
  asyncHandler(async (req, res) => {
    const created = await createProgram(parseProgramBody(req.body));
    res.status(201).json({ program: created });
  }),
);

adminRouter.put(
  '/programs/:id',
  asyncHandler(async (req, res) => {
    const updated = await updateProgram(String(req.params.id), parseProgramBody(req.body));
    res.json({ program: updated });
  }),
);

adminRouter.delete(
  '/programs/:id',
  asyncHandler(async (req, res) => {
    await deleteProgram(String(req.params.id));
    res.json({ ok: true });
  }),
);

adminRouter.put(
  '/schedule',
  asyncHandler(async (req, res) => {
    const imageUrl = requireString(req.body?.imageUrl, 'Изображение расписания', 500);
    if (!imageUrl.startsWith('/api/uploads/') && !imageUrl.startsWith('/brand/')) {
      fail(400, 'VALIDATION_ERROR', 'Недопустимый путь к изображению расписания');
    }
    const updated = await updateSchedule({
      title: requireString(req.body?.title, 'Заголовок расписания', 200),
      caption: optionalString(req.body?.caption, 'Подпись', 300),
      text: optionalString(req.body?.text, 'Текст расписания', 4000),
      imageUrl,
    });
    res.json({ schedule: updated });
  }),
);

adminRouter.post(
  '/uploads/schedule',
  upload.single('image'),
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) fail(400, 'FILE_REQUIRED', 'Выберите изображение расписания');
    const ext = detectImageExtension(file.buffer);
    if (!ext) fail(400, 'UNSUPPORTED_IMAGE', 'Поддерживаются только PNG, JPEG и WebP');
    await fs.mkdir(config.uploadDir, { recursive: true });
    const filename = `schedule-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const destination = path.join(config.uploadDir, filename);
    await fs.writeFile(destination, file.buffer);
    res.status(201).json({ url: `/api/uploads/${filename}`, size: file.size });
  }),
);

function validateHttpUrl(value: unknown, field: string): string {
  const url = requireString(value, field, 1000);
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
  } catch {
    fail(400, 'VALIDATION_ERROR', `Поле «${field}» должно быть ссылкой http(s)`);
  }
  return url;
}

adminRouter.put(
  '/content/:key',
  asyncHandler(async (req, res) => {
    const key = String(req.params.key);
    if (key === 'merch') {
      const body = req.body ?? {};
      const rulesRaw = Array.isArray(body.rules) ? body.rules : [];
      const rules = rulesRaw
        .slice(0, 6)
        .map((rule: unknown) => optionalString(rule, 'Правило', 400))
        .filter((rule: string) => rule.length > 0);
      const data = {
        eyebrow: optionalString(body.eyebrow, 'Надзаголовок', 120),
        title: requireString(body.title, 'Заголовок блока мерча', 250),
        subtitle: optionalString(body.subtitle, 'Подзаголовок', 300),
        rules,
        prizeNote: optionalString(body.prizeNote, 'Где получить подарок', 500),
      };
      res.json({ block: await updateContentBlock('merch', data) });
      return;
    }
    if (key === 'feedback') {
      const body = req.body ?? {};
      const data = {
        eyebrow: optionalString(body.eyebrow, 'Надзаголовок', 120),
        title: requireString(body.title, 'Заголовок блока отзыва', 250),
        text: optionalString(body.text, 'Текст отзыва', 2000),
        buttonLabel: requireString(body.buttonLabel, 'Текст кнопки', 200),
        link: validateHttpUrl(body.link, 'Ссылка на отзыв'),
        note: optionalString(body.note, 'Примечание', 300),
      };
      res.json({ block: await updateContentBlock('feedback', data) });
      return;
    }
    fail(404, 'INVALID_BLOCK', 'Неизвестный блок контента');
  }),
);

adminRouter.put(
  '/event',
  asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    const title = requireString(body.title, 'Название мероприятия', 200);
    const parseDate = (value: unknown, field: string): string | null => {
      if (value === null || value === undefined || value === '') return null;
      if (typeof value !== 'string') fail(400, 'VALIDATION_ERROR', `Поле «${field}» должно быть датой`);
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) fail(400, 'VALIDATION_ERROR', `Некорректная дата в поле «${field}»`);
      return date.toISOString();
    };
    const eventAt = parseDate(body.eventAt, 'Дата мероприятия');
    const nextEventAt = parseDate(body.nextEventAt, 'Дата следующего мероприятия');
    if (typeof body.isActive !== 'boolean') {
      fail(400, 'VALIDATION_ERROR', 'Поле isActive должно быть логическим значением');
    }
    const result = await updateEventSetting({ title, eventAt, nextEventAt, isActive: body.isActive });
    res.json({ event: result.event, updatedSessionCount: result.updatedSessionCount });
  }),
);

adminRouter.get(
  '/export.xlsx',
  asyncHandler(async (req, res) => {
    const actor = staffFrom(res);
    const snapshot = await getAnalyticsSnapshot();
    const buffer = await buildExcelWorkbook(snapshot);
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
    const filename = `college-quest-analytics-${stamp}.xlsx`;
    logger.info('export_xlsx', { actorId: actor.id, registered: snapshot.sessions.length });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  }),
);

adminRouter.post(
  '/sync',
  asyncHandler(async (_req, res) => {
    const result = await syncNow('manual');
    res.json({
      sync: result,
      dbOnline: runtime.dbOnline,
      lastSyncAt: runtime.lastSyncAt,
    });
  }),
);
