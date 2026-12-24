import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeSessionExpiresAt,
  generateParticipantCode,
  generateStationCode,
  normalizeStationCodeInput,
  normalizeSessionCodeInput,
} from '../src/codes';
import { SESSION_CODE_REGEX } from '../src/config';
import { LoginRateLimiter } from '../src/rate-limit';
import { ArchiveStore } from '../src/archive';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

test('код участника: 8 символов, только однозначные буквы и цифры, минимум одна цифра', () => {
  for (let i = 0; i < 150; i += 1) {
    const code = generateParticipantCode();
    assert.match(code, SESSION_CODE_REGEX);
    assert.equal(code.length, 8);
    assert.ok(!/[01OIL]/.test(code), `неоднозначный символ в ${code}`);
    assert.match(code, /[2-9]/);
  }
});

test('код станции: ровно 6 цифр; нормализация понимает QR-текст и отвергает лишние цифры', () => {
  for (let i = 0; i < 50; i += 1) assert.match(generateStationCode(), /^\d{6}$/);
  assert.equal(normalizeStationCodeInput('042817'), '042817');
  assert.equal(normalizeStationCodeInput('CQ:042817'), '042817');
  assert.equal(normalizeStationCodeInput('https://example.test/?code=123456'), '123456');
  assert.equal(normalizeStationCodeInput('12345'), null);
  assert.equal(normalizeStationCodeInput('1234567'), null);
  assert.equal(normalizeStationCodeInput('12a456'), null);
});

test('нормализация кода сессии: регистр и пробелы/дефисы не важны', () => {
  assert.equal(normalizeSessionCodeInput(' sabc-2345 '), 'SABC2345');
});

test('срок сессии: 14 дней или за 12 часов до следующего мероприятия — что раньше', () => {
  const created = new Date('2026-05-01T10:00:00.000Z');
  assert.equal(computeSessionExpiresAt(created, null).getTime(), created.getTime() + 14 * DAY);

  const farNext = new Date(created.getTime() + 20 * DAY);
  assert.equal(computeSessionExpiresAt(created, farNext).getTime(), created.getTime() + 14 * DAY);

  const nearNext = new Date(created.getTime() + 2 * DAY);
  assert.equal(computeSessionExpiresAt(created, nearNext).getTime(), nearNext.getTime() - 12 * HOUR);

  // Ровно на границе: 12 часов до следующего события = 14 дней после создания.
  const boundary = new Date(created.getTime() + 14 * DAY + 12 * HOUR);
  assert.equal(computeSessionExpiresAt(created, boundary).getTime(), created.getTime() + 14 * DAY);
});

test('rate-limit: после N ошибок вход блокируется, затем снова доступен', async () => {
  const limiter = new LoginRateLimiter(3, 200, 60);
  assert.equal(limiter.check('ip').allowed, true);
  assert.equal(limiter.recordFailure('ip').remaining, 2);
  assert.equal(limiter.recordFailure('ip').remaining, 1);
  const third = limiter.recordFailure('ip');
  assert.equal(third.blocked, true);
  const blocked = limiter.check('ip');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
  // Другой IP не заблокирован.
  assert.equal(limiter.check('other-ip').allowed, true);
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(limiter.check('ip').allowed, true);

  limiter.recordSuccess('ip');
  const fresh = limiter.check('ip');
  assert.equal(fresh.remaining, 3);
});

test('архив: атомарная запись, резервная копия и восстановление после повреждения', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-archive-'));
  const file = path.join(dir, 'archive.json');
  const archive = new ArchiveStore(file);
  const now = new Date().toISOString();
  archive.put('users', {
    id: 'admin-1',
    accessCode: 'ADM-TEST-123456',
    role: 'ADMIN',
    label: 'Администратор',
    createdBy: 'system',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  archive.put('codes', {
    id: 'code-1',
    code: '123456',
    stationId: 'station-official',
    createdBy: 'admin-1',
    createdAt: now,
    expiresAt: new Date(Date.now() + HOUR).toISOString(),
    isUsed: false,
    usedBySession: null,
    useCount: 0,
    updatedAt: now,
    deletedAt: null,
  });
  // Вторая запись создаёт .bak с предыдущей валидной версией.
  archive.put('codes', {
    id: 'code-2',
    code: '654321',
    stationId: 'station-official',
    createdBy: 'admin-1',
    createdAt: now,
    expiresAt: new Date(Date.now() + HOUR).toISOString(),
    isUsed: false,
    usedBySession: null,
    useCount: 0,
    updatedAt: now,
    deletedAt: null,
  });
  assert.ok(fs.existsSync(`${file}.bak`));

  // Повреждаем основной файл — должен загрузиться .bak.
  fs.writeFileSync(file, '{broken json', 'utf8');
  const recovered = new ArchiveStore(file);
  assert.equal(recovered.get('users', 'admin-1')?.accessCode, 'ADM-TEST-123456');
  assert.ok(recovered.get('codes', 'code-1'));
  assert.equal(recovered.get('codes', 'code-2'), null);

  // Пользователи никогда не удаляются и не очищаются как tombstones.
  const old = new Date(Date.now() - 100 * DAY).toISOString();
  recovered.put('users', { ...recovered.get('users', 'admin-1')!, updatedAt: old });
  recovered.put('codes', { ...recovered.get('codes', 'code-1')!, deletedAt: old, updatedAt: old });
  const removed = recovered.pruneTombstones(Date.now() - 30 * DAY);
  assert.equal(removed, 1);
  assert.equal(recovered.get('codes', 'code-1'), null);
  assert.equal(recovered.get('users', 'admin-1')?.accessCode, 'ADM-TEST-123456');
  assert.equal(recovered.hardDelete('users', 'admin-1'), false);
  assert.ok(recovered.get('users', 'admin-1'));

  fs.rmSync(dir, { recursive: true, force: true });
});
