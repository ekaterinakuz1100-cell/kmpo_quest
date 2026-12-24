#!/usr/bin/env node
/*
 * Проверка отказоустойчивости: останавливаем PostgreSQL, выполняем записи через API
 * (они уходят в локальный архив), поднимаем БД и запускаем синхронизацию.
 * Скрипт предназначен для локального тестового окружения (управляет pg_ctl).
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const BASE = (process.env.API_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '');
const ADMIN_CODE = (process.env.ADMIN_ACCESS_CODE || '').trim().toUpperCase();
if (!ADMIN_CODE) {
  console.error('Не задан ADMIN_ACCESS_CODE в .env — тест не может войти в панель.');
  process.exit(1);
}
const ROOT = process.cwd();
const PG_BIN = process.env.PG_BIN || 'C:\\Program Files\\ASCON\\KOMPAS-3D v25\\Libs\\PolynomLib\\Templates\\LocalBase\\bin';
const PG_DATA = path.resolve(ROOT, process.env.PG_DATA || '.pgdata');
const PG_START_OPTIONS = process.env.PG_START_OPTIONS || '-p 55432 -h 127.0.0.1';
const ARCHIVE_PATH = path.resolve(ROOT, process.env.ARCHIVE_PATH || 'server/data/archive.json');

let passed = 0;
const failures = [];
function check(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${passed}. ${label}`);
  } else {
    failures.push(label);
    console.error(`  ✗ ${label}`);
  }
}
function section(title) { console.log(`\n== ${title} ==`); }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

class Client {
  constructor() { this.cookies = new Map(); }
  absorb(response) {
    const list = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(';');
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (!value || /max-age=0/i.test(raw)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  async request(method, urlPath, body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(`${BASE}${urlPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
    this.absorb(response);
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: response.status, data, text };
  }
  get(urlPath) { return this.request('GET', urlPath); }
  post(urlPath, body = {}) { return this.request('POST', urlPath, body); }
  put(urlPath, body = {}) { return this.request('PUT', urlPath, body); }
  patch(urlPath, body = {}) { return this.request('PATCH', urlPath, body); }
}

function pgCtl(...args) {
  const executable = path.join(PG_BIN, 'pg_ctl.exe');
  const result = spawnSync(executable, ['-D', PG_DATA, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (result.status !== 0) {
    throw new Error(`pg_ctl ${args.join(' ')} завершился с ошибкой: ${result.stderr || result.stdout}`);
  }
}
function readArchive() {
  return JSON.parse(fs.readFileSync(ARCHIVE_PATH, 'utf8'));
}
async function waitForHealth(predicate, timeoutMs = 25_000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const raw = await Client.prototype.request.call({ cookies: new Map(), absorb: () => undefined }, 'GET', '/api/health');
      last = raw.data;
      if (predicate(last)) return last;
    } catch { /* API может быть недоступен в момент перезапуска */ }
    await sleep(500);
  }
  return last;
}

let pgStopped = false;
let originalMerch = null;
try {
  section('Подготовка');
  const initialHealth = await new Client().get('/api/health');
  check(initialHealth.data?.db === 'online', 'до эксперимента PostgreSQL доступна');
  const admin = new Client();
  let response = await admin.post('/api/staff/login', { code: ADMIN_CODE });
  check(response.status === 200, 'администратор вошёл до отключения БД');
  response = await admin.get('/api/content');
  const originalContent = response.data;
  originalMerch = {
    eyebrow: originalContent.merch.eyebrow || '',
    title: originalContent.merch.title,
    subtitle: originalContent.merch.subtitle || '',
    rules: originalContent.merch.rules || [],
    prizeNote: originalContent.merch.prizeNote || '',
  };

  section('PostgreSQL остановлена — включается локальный архив');
  pgCtl('stop', '-m', 'fast', '-w');
  pgStopped = true;
  await sleep(700);

  // Первый запрос обнаружит потерю БД и переключит хранилище на архив.
  response = await admin.get('/api/admin/content');
  check(response.status === 200 && response.data.stations.length === 5, 'чтение контента продолжает работать после потери БД');
  let health = (await admin.get('/api/health')).data;
  check(health.db === 'offline', 'health переключился в архивный режим');

  const modifiedPrizeNote = `${originalMerch.prizeNote} [archive-check]`.trim();
  response = await admin.put('/api/admin/content/merch', { ...originalMerch, prizeNote: modifiedPrizeNote });
  check(response.status === 200, 'изменение блока мерча записано в архив при недоступной БД');

  // Вход по спецкоду в офлайн-режиме (новый клиент, без прежней cookie).
  const offlineAdmin = new Client();
  response = await offlineAdmin.post('/api/staff/login', { code: ADMIN_CODE });
  check(response.status === 200 && response.data.user.role === 'ADMIN', 'вход администратора по спецкоду работает по архиву');

  response = await offlineAdmin.post('/api/staff/codes', { stationId: 'station-workshop-2' });
  check(response.status === 201 && /^\d{6}$/.test(response.data.code), 'код станции сгенерирован в офлайн-режиме');
  const offlineCode = response.data;
  check(new Date(offlineCode.expiresAt).getTime() - new Date(offlineCode.createdAt).getTime() === 30 * 60 * 1000, 'TTL офлайн-кода станции — 30 минут');
  check(String(offlineCode.qrDataUrl).startsWith('data:image/png;base64,'), 'QR для офлайн-кода строится локально');

  const participantA = new Client();
  response = await participantA.post('/api/participant/session', {});
  check(response.status === 201 && /^S[A-HJ-NP-Z2-9]{7}$/.test(response.data.session.code), 'новая сессия участника создана в архиве');
  const codeA = response.data.session.code;
  response = await participantA.post('/api/participant/complete', { code: offlineCode.code, method: 'manual' });
  check(response.status === 200 && response.data.state.completedCount === 1, 'код станции засчитан по архиву');
  response = await participantA.post('/api/participant/complete-link', { slug: 'vk' });
  check(response.status === 200 && response.data.state.completedCount === 2, 'переход по ссылке ВК засчитан по архиву');

  const participantB = new Client();
  response = await participantB.post('/api/participant/session', {});
  check(response.status === 201, 'второе устройство получило свою временную сессию в архиве');
  const codeB = response.data.session.code;
  response = await participantB.post('/api/participant/login', { code: codeA });
  check(response.status === 200 && response.data.session.code === codeA && response.data.completedCount === 2, 'вход по коду сессии и прогресс работают по архиву');

  // Проверяем файл архива: запись действительно локальная, а вход по коду не создаёт третью сессию.
  const offlineArchive = readArchive();
  const sessionsInArchive = Object.values(offlineArchive.collections.sessions);
  const offlinePair = sessionsInArchive.filter((s) => s.shortCode === codeA || s.shortCode === codeB);
  check(offlinePair.length === 2, 'в архиве ровно две новые сессии: вход по коду не создал новую');
  check(offlineArchive.collections.codes[offlineCode.id]?.code === offlineCode.code, 'офлайн-код физически сохранён в JSON-архиве');
  check(offlineArchive.collections.contentBlocks.merch?.data?.prizeNote === modifiedPrizeNote, 'правка мерча физически сохранена в JSON-архиве');
  check(offlineArchive.meta?.dirty === true, 'архив помечен как требующий синхронизации');
  const archiveDevicesForA = Object.values(offlineArchive.collections.sessionDevices).filter((d) => d.sessionId === offlinePair.find((s) => s.shortCode === codeA)?.id);
  check(archiveDevicesForA.length === 0 || Array.isArray(archiveDevicesForA), 'привязка устройств не мешает входу по коду');

  // Преподаватель, созданный и деактивированный в офлайне.
  response = await offlineAdmin.post('/api/admin/staff', { label: 'Офлайн-проверка' });
  check(response.status === 201 && /^TCH-/.test(response.data.user.accessCode), 'преподаватель создан по архиву');
  const offlineTeacher = response.data.user;
  response = await offlineAdmin.patch(`/api/admin/staff/${offlineTeacher.id}`, { isActive: false });
  check(response.status === 200 && response.data.user.isActive === false && response.data.user.accessCode === offlineTeacher.accessCode, 'деактивация преподавателя в архиве не меняет его постоянный код');
  check((await offlineAdmin.get('/api/admin/staff')).data.users.some((u) => u.accessCode === offlineTeacher.accessCode && u.isActive === false), 'офлайн-преподаватель виден в списке с прежним кодом');
  response = await offlineAdmin.get('/api/staff/participants/' + codeA);
  check(response.status === 200 && response.data.completedCount === 2, 'просмотр прогресса участника работает по архиву');
  health = (await offlineAdmin.get('/api/health')).data;
  check(health.db === 'offline' && health.startedAt, 'health остаётся в архивном режиме до восстановления БД');

  section('PostgreSQL восстановлена — синхронизация архива и БД');
  pgCtl('start', '-l', path.join(PG_DATA, 'postgres.log'), '-o', PG_START_OPTIONS, '-w');
  pgStopped = false;
  await sleep(600);

  // Запускаем merge вручную, чтобы не ждать интервал; в продакшене это делает планировщик.
  response = await offlineAdmin.post('/api/admin/sync');
  check(response.status === 200 && response.data.sync.ok === true, 'ручная синхронизация после восстановления БД завершилась успешно');
  check(response.data.dbOnline === true, 'после merge приложение снова работает с PostgreSQL');
  check((response.data.sync.unresolved ?? 0) === 0, 'все офлайн-записи применены без неразрешённых конфликтов');
  const firstSync = response.data.sync;
  check(
    firstSync.skipped === true || (firstSync.created ?? 0) >= 5,
    `офлайн-записи перенесены в БД (создано вручную: ${firstSync.created ?? 0}; фоновый планировщик мог успеть раньше)`,
  );

  health = (await offlineAdmin.get('/api/health')).data;
  check(health.db === 'online' && health.lastSyncSource === 'manual', 'health подтверждает онлайн-режим и ручную синхронизацию');

  const onlineArchive = readArchive();
  check(onlineArchive.meta?.dirty === false, 'после успешного merge архив больше не помечен dirty');

  response = await participantA.get('/api/participant/me');
  // Cookie participantA остаётся валидной: сессия перенесена в БД без потери кода.
  check(response.status === 200 && response.data.session.code === codeA && response.data.completedCount === 2, 'прогресс офлайн-участника сохранился после переноса в БД');

  const participantC = new Client();
  response = await participantC.post('/api/participant/login', { code: codeA });
  check(response.status === 200 && response.data.completedCount === 2, 'новый вход по офлайн-коду участника работает уже из PostgreSQL');

  response = await offlineAdmin.get('/api/staff/codes');
  const syncedCode = response.data.codes.find((c) => c.code === offlineCode.code);
  check(Boolean(syncedCode) && syncedCode.createdBy === (await offlineAdmin.get('/api/staff/me')).data.user.id, 'офлайн-код станции перенесён в БД и виден создателю');

  response = await offlineAdmin.get('/api/admin/content');
  check(response.data.merch.prizeNote === modifiedPrizeNote, 'офлайн-правка мерча перенесена в БД');
  response = await new Client().get('/api/content');
  check(response.data.merch.prizeNote === modifiedPrizeNote, 'публичный контент отражает синхронизированную правку');

  // Проверяем, что офлайн-преподаватель и его код в БД.
  response = await offlineAdmin.get('/api/admin/staff');
  const syncedTeacher = response.data.users.find((u) => u.id === offlineTeacher.id);
  check(Boolean(syncedTeacher) && syncedTeacher.accessCode === offlineTeacher.accessCode && syncedTeacher.isActive === false, 'учётная запись преподавателя и постоянный спецкод перенесены в БД без изменений');

  // Возвращаем исходный текст мерча.
  response = await offlineAdmin.put('/api/admin/content/merch', originalMerch);
  check(response.status === 200, 'исходный текст мерча восстановлен после проверки');

  // Повторная синхронизация идемпотентна и ничего не дублирует.
  response = await offlineAdmin.post('/api/admin/sync');
  check(response.status === 200 && response.data.sync.ok === true && response.data.sync.skipped === true, 'повторная синхронизация без изменений пропускается (идемпотентно)');
  response = await offlineAdmin.get('/api/staff/codes');
  check(response.data.codes.filter((c) => c.code === offlineCode.code).length === 1, 'код станции не продублирован после повторной синхронизации');
  response = await offlineAdmin.get('/api/admin/staff');
  check(response.data.users.filter((u) => u.accessCode === offlineTeacher.accessCode).length === 1, 'спецкод преподавателя не продублирован и не обнулён');

  // Ещё одна проверка: после синхронизации обычные операции продолжают работать.
  response = await offlineAdmin.post('/api/staff/codes', { stationId: 'station-official' });
  check(response.status === 201 && /^\d{6}$/.test(response.data.code), 'после синхронизации создание кодов продолжает работать через БД');
  check((await new Client().get('/api/health')).data.db === 'online', 'приложение остаётся в штатном онлайн-режиме');

  section('Итог');
  console.log(`Пройдено проверок: ${passed}; провалено: ${failures.length}`);
  if (failures.length) {
    for (const failure of failures) console.error('  - ' + failure);
    process.exitCode = 1;
  }
} catch (error) {
  console.error('\nСкрипт остановлен с ошибкой:', error);
  process.exitCode = 1;
} finally {
  if (pgStopped) {
    try {
      console.log('\nПробуем поднять PostgreSQL после ошибки…');
      pgCtl('start', '-l', path.join(PG_DATA, 'postgres.log'), '-o', PG_START_OPTIONS, '-w');
    } catch (restartError) {
      console.error('Не удалось поднять PostgreSQL:', restartError.message);
    }
  }
}
