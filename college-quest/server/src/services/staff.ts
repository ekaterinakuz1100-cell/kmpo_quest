import crypto from 'node:crypto';
import { config } from '../config';
import { fail, withStore } from '../ops';
import { getArchiveStore } from '../runtime-store';
import { toPlainRow } from '../collections';
import { generateStaffCode, normalizeAccessCode } from '../baseline';
import { logger } from '../logger';

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function asString(value: unknown): string {
  return String(value ?? '').trim();
}

export async function findActiveStaffByAccessCode(codeRaw: string) {
  const code = normalizeAccessCode(codeRaw);
  const { data } = await withStore(
    'staff.findByCode',
    async (client) => {
      const user = await client.user.findUnique({ where: { accessCode: code } });
      if (!user || !user.isActive) return null;
      getArchiveStore().mirrorMany('users', [user]);
      return toPlainRow('users', user);
    },
    () => {
      const user = getArchiveStore().findOne('users', (row) => row.accessCode === code);
      return user && user.isActive ? user : null;
    },
  );
  return data;
}

export async function createStaffSession(user: { id: string } | Record<string, any>) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.adminSessionTtlHours * 60 * 60 * 1000);
  const row = {
    id: crypto.randomUUID(),
    tokenHash,
    userId: user.id,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    revokedAt: null,
    updatedAt: now.toISOString(),
    deletedAt: null,
  };
  const { data } = await withStore(
    'staff.session.create',
    async (client) => {
      const created = await client.adminSession.create({ data: toDbSession(row) });
      const plain = toPlainRow('adminSessions', created);
      getArchiveStore().mirrorMany('adminSessions', [plain]);
      return plain;
    },
    () => getArchiveStore().put('adminSessions', row, { dirty: true }),
  );
  return { token, expiresAt: data.expiresAt, session: data };
}

function toDbSession(row: Record<string, any>) {
  return {
    id: row.id,
    tokenHash: row.tokenHash,
    userId: row.userId,
    createdAt: new Date(row.createdAt),
    expiresAt: new Date(row.expiresAt),
    revokedAt: row.revokedAt ? new Date(row.revokedAt) : null,
    deletedAt: row.deletedAt ? new Date(row.deletedAt) : null,
  };
}

export interface StaffPrincipal {
  id: string;
  accessCode: string;
  role: 'TEACHER' | 'ADMIN';
  label: string | null;
  isActive: boolean;
  createdAt: string;
}

export async function authenticateStaffToken(token: string | undefined | null): Promise<{ user: StaffPrincipal; sessionId: string } | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const { data } = await withStore(
    'staff.session.authenticate',
    async (client) => {
      const session = await client.adminSession.findUnique({
        where: { tokenHash },
        include: { user: true },
      });
      if (!session) return null;
      const now = Date.now();
      if (
        session.deletedAt ||
        session.revokedAt ||
        new Date(session.expiresAt).getTime() <= now ||
        !session.user ||
        !session.user.isActive
      ) {
        return null;
      }
      const archive = getArchiveStore();
      archive.mirrorMany('adminSessions', [session]);
      archive.mirrorMany('users', [session.user]);
      return {
        user: toPlainRow('users', session.user) as StaffPrincipal,
        sessionId: session.id,
      };
    },
    () => {
      const archive = getArchiveStore();
      const session = archive.findOne('adminSessions', (row) => row.tokenHash === tokenHash);
      if (!session || session.deletedAt || session.revokedAt) return null;
      if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
      const user = archive.get('users', session.userId);
      if (!user || !user.isActive) return null;
      return {
        user: toPlainRow('users', user) as StaffPrincipal,
        sessionId: session.id,
      };
    },
  );
  return data;
}

export async function revokeStaffSessionByToken(token: string | undefined | null): Promise<void> {
  if (!token) return;
  const tokenHash = hashToken(token);
  const now = new Date().toISOString();
  await withStore(
    'staff.session.revoke',
    async (client) => {
      const session = await client.adminSession.findUnique({ where: { tokenHash } });
      if (!session || session.revokedAt) return;
      const updated = await client.adminSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date(now) },
      });
      getArchiveStore().mirrorMany('adminSessions', [updated]);
    },
    () => {
      const archive = getArchiveStore();
      const session = archive.findOne('adminSessions', (row) => row.tokenHash === tokenHash);
      if (session && !session.revokedAt) {
        archive.put('adminSessions', { ...session, revokedAt: now, updatedAt: now }, { dirty: true });
      }
    },
  );
}

export async function listStaffUsers() {
  const { data } = await withStore(
    'staff.list',
    async (client) => {
      const users = await client.user.findMany({ orderBy: { createdAt: 'asc' } });
      getArchiveStore().mirrorMany('users', users);
      return users.map((user) => toPlainRow('users', user));
    },
    () => getArchiveStore().all('users'),
  );
  data.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  return data;
}

export async function createTeacher(input: { label?: string | null }, createdBy: string) {
  const now = new Date().toISOString();
  const label = input.label ? asString(input.label).slice(0, 120) : null;
  const { data } = await withStore(
    'staff.createTeacher',
    async (client) => {
      // Уникальность гарантируется и уникальным индексом БД; GENERATE проверяет существующие коды.
      const existing = await client.user.findMany({ select: { accessCode: true } });
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const code = generateStaffCode('TCH', existing.map((u) => u.accessCode));
        const collision = await client.user.findUnique({ where: { accessCode: code } });
        if (collision) continue;
        const user = await client.user.create({
          data: {
            accessCode: code,
            role: 'TEACHER',
            label,
            createdBy,
            isActive: true,
          },
        });
        const plain = toPlainRow('users', user);
        getArchiveStore().mirrorMany('users', [plain]);
        return plain;
      }
      fail(500, 'CODE_GENERATION_FAILED', 'Не удалось сгенерировать уникальный спецкод преподавателя');
    },
    () => {
      const archive = getArchiveStore();
      const code = generateStaffCode('TCH', archive.all('users').map((u) => u.accessCode));
      const row = {
        id: crypto.randomUUID(),
        accessCode: code,
        role: 'TEACHER',
        label,
        createdBy,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      return archive.put('users', row, { dirty: true });
    },
  );
  return data;
}

export async function setTeacherActive(id: string, isActive: boolean, actorId: string) {
  const nowIso = new Date().toISOString();
  const now = new Date(nowIso);
  const { data } = await withStore(
    'staff.setTeacherActive',
    async (client) => {
      const target = await client.user.findUnique({ where: { id } });
      if (!target) fail(404, 'STAFF_NOT_FOUND', 'Сотрудник не найден');
      if (target.role !== 'TEACHER') {
        fail(403, 'NOT_TEACHER', 'Можно деактивировать только учётные записи преподавателей');
      }
      if (target.id === actorId) fail(400, 'CANNOT_DEACTIVATE_SELF', 'Нельзя деактивировать собственную учётную запись');

      // accessCode не входит в data и никогда не изменяется/не очищается.
      const updated = await client.user.update({ where: { id }, data: { isActive } });
      if (!isActive) {
        await client.adminSession.updateMany({
          where: { userId: id, revokedAt: null, deletedAt: null },
          data: { revokedAt: now },
        });
      }
      const archive = getArchiveStore();
      archive.mirrorMany('users', [updated]);
      if (!isActive) {
        const sessions = await client.adminSession.findMany({ where: { userId: id } });
        archive.mirrorMany('adminSessions', sessions);
      }
      return toPlainRow('users', updated);
    },
    () => {
      const archive = getArchiveStore();
      const target = archive.get('users', id);
      if (!target) fail(404, 'STAFF_NOT_FOUND', 'Сотрудник не найден');
      if (target.role !== 'TEACHER') {
        fail(403, 'NOT_TEACHER', 'Можно деактивировать только учётные записи преподавателей');
      }
      if (target.id === actorId) fail(400, 'CANNOT_DEACTIVATE_SELF', 'Нельзя деактивировать собственную учётную запись');
      const updated = archive.put('users', { ...target, isActive, updatedAt: nowIso }, { dirty: true });
      if (!isActive) {
        for (const session of archive.active('adminSessions')) {
          if (session.userId === id && !session.revokedAt) {
            archive.put('adminSessions', { ...session, revokedAt: nowIso, updatedAt: nowIso }, { dirty: true });
          }
        }
      }
      return updated;
    },
  );
  if (!isActive) logger.info('teacher_deactivated', { teacherId: id, actorId });
  return data;
}

export async function updateTeacherLabel(id: string, label: string | null) {
  const nowIso = new Date().toISOString();
  const { data } = await withStore(
    'staff.teacher.label',
    async (client) => {
      const target = await client.user.findUnique({ where: { id } });
      if (!target) fail(404, 'STAFF_NOT_FOUND', 'Сотрудник не найден');
      if (target.role !== 'TEACHER') fail(403, 'NOT_TEACHER', 'Метка доступна только для преподавателей');
      const updated = await client.user.update({ where: { id }, data: { label } });
      getArchiveStore().mirrorMany('users', [updated]);
      return toPlainRow('users', updated);
    },
    () => {
      const archive = getArchiveStore();
      const target = archive.get('users', id);
      if (!target) fail(404, 'STAFF_NOT_FOUND', 'Сотрудник не найден');
      if (target.role !== 'TEACHER') fail(403, 'NOT_TEACHER', 'Метка доступна только для преподавателей');
      return archive.put('users', { ...target, label, updatedAt: nowIso }, { dirty: true });
    },
  );
  return data;
}
