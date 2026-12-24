#!/usr/bin/env node
/* Интеграционная проверка API: роли, коды, TTL, сроки, контент, Excel, очистка, rate-limit. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ExcelJS from 'exceljs';
import prismaPkg from '@prisma/client';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const { PrismaClient } = prismaPkg;
const prisma = new PrismaClient();
const BASE = (process.env.API_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '');
const ADMIN_CODE = (process.env.ADMIN_ACCESS_CODE || '').trim().toUpperCase();
if (!ADMIN_CODE) {
  console.error('Не задан ADMIN_ACCESS_CODE в .env — тест не может войти в панель.');
  process.exit(1);
}
const ARTIFACTS = path.resolve(process.env.ARTIFACTS_DIR || 'tests-artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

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
function section(title) {
  console.log(`\n== ${title} ==`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

class Client {
  constructor() {
    this.cookies = new Map();
  }
  cookieHeader() {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
  }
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
  async request(method, urlPath, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(`${BASE}${urlPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    this.absorb(response);
    const buffer = Buffer.from(await response.arrayBuffer());
    let data = null;
    if ((response.headers.get('content-type') || '').includes('application/json') && buffer.length) {
      try {
        data = JSON.parse(buffer.toString('utf8'));
      } catch {
        data = null;
      }
    }
    return { status: response.status, headers: response.headers, data, buffer };
  }
  async raw(method, urlPath) {
    const headers = {};
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(`${BASE}${urlPath}`, { method, headers });
    this.absorb(response);
    return { status: response.status, headers: response.headers, buffer: Buffer.from(await response.arrayBuffer()) };
  }
  get(urlPath) { return this.request('GET', urlPath); }
  post(urlPath, body = {}) { return this.request('POST', urlPath, body); }
  put(urlPath, body = {}) { return this.request('PUT', urlPath, body); }
  patch(urlPath, body = {}) { return this.request('PATCH', urlPath, body); }
  delete(urlPath) { return this.request('DELETE', urlPath); }
}

function rawHttp({ localAddress, method = 'POST', urlPath, body }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port: Number(new URL(BASE).port || 4000),
        path: urlPath,
        method,
        localAddress,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          let data = null;
          try { data = JSON.parse(text); } catch { /* ignore */ }
          resolve({ status: res.statusCode, headers: res.headers, data });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

let teacher = null;
let teacherCode = '';
let teacherId = '';
let teacherClient = null;
let admin = null;
let p1 = null;
let p2 = null;
let p1Code = '';
let expiredCodeId = null;
let cleanupSession = null;

try {
  section('Исходные данные и контент из ТЗ');
  const health = await (await fetch(`${BASE}/api/health`)).json();
  check(health.db === 'online', 'PostgreSQL доступна');
  const publicContentResponse = await new Client().get('/api/content');
  const content0 = publicContentResponse.data;
  check(publicContentResponse.status === 200 && content0.stations.length === 5, 'публичный контент: 5 станций');
  check(content0.directions.length === 3 && content0.directions.reduce((sum, d) => sum + d.programs.length, 0) === 12, '3 направления и 12 программ');
  const allPrograms = content0.directions.flatMap((d) => d.programs);
  const finance = allPrograms.find((p) => p.code === '38.02.06');
  check(
    Boolean(finance) && finance.qualification === 'Финансист' && finance.budget9 === 55 && finance.paid9 === 125 &&
      finance.duration11 === '1 год 10 месяцев' && finance.paid11 === 30 && finance.price === 280000,
    'данные программы «Финансы» соответствуют ТЗ',
  );
  check(finance.extraQualification.includes('Специалист по внутреннему контролю') && finance.extraQualification.includes('Специалист в сфере закупок'), 'рабочие профессии «Финансы» на месте');
  const longProgram = allPrograms.find((p) => p.code === '46.02.02');
  check(Boolean(longProgram) && longProgram.budget9 === null && longProgram.paid9 === 30 && longProgram.price === 250000, 'программа 46.02.02: бюджет «—», 30 платных мест, 250 000 ₽');
  const itProgram = allPrograms.find((p) => p.code === '09.02.06');
  check(Boolean(itProgram) && itProgram.duration9 === '3 года 10 месяцев' && itProgram.budget9 === 20 && itProgram.paid9 === 40, 'программа 09.02.06: срок 3 года 10 месяцев, 20/40 мест');
  const vkStation = content0.stations.find((s) => s.slug === 'vk');
  const maxStation = content0.stations.find((s) => s.slug === 'max');
  check(vkStation.linkUrl === 'https://vk.ru/college_ranepa' && maxStation.linkUrl === 'https://max.ru/id7729050901_gos9', 'ссылки ВК и MAX соответствуют ТЗ');
  check(content0.feedback.link === 'https://yandex.ru/maps/-/CHCTjH5e', 'ссылка отзыва соответствует ТЗ');
  const contentHtml = JSON.stringify(content0);
  check(!/utm_source|utm_medium|mc\.yandex\.ru|metrika/i.test(contentHtml), 'в контенте нет UTM-меток и Яндекс Метрики');
  const originalContent = JSON.parse(JSON.stringify(content0));

  section('Администратор и преподаватель: роли и постоянные спецкоды');
  admin = new Client();
  let response = await admin.post('/api/staff/login', { code: ADMIN_CODE });
  check(response.status === 200 && response.data.user.role === 'ADMIN', 'вход администратора по спецкоду из .env');
  check([...admin.cookies.keys()].includes('cq_staff'), 'сессия админки установлена в httpOnly cookie');
  response = await admin.get('/api/staff/me');
  check(response.status === 200 && response.data.user.role === 'ADMIN', 'GET /api/staff/me подтверждает администратора');

  response = await admin.post('/api/admin/staff', { label: 'E2E преподаватель' });
  check(response.status === 201 && response.data.user.role === 'TEACHER' && /^TCH-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(response.data.user.accessCode), 'админ создаёт преподавателя, код формата TCH-XXXX-XXXX-XXXX');
  teacher = response.data.user;
  teacherCode = teacher.accessCode;
  teacherId = teacher.id;
  check(!/^S[A-HJ-NP-Z2-9]{7}$/.test(teacherCode), 'спецкод преподавателя не пересекается с форматом кодов участников');

  response = await admin.patch(`/api/admin/staff/${teacherId}`, { accessCode: 'NEW-CODE' });
  check(response.status === 400 && response.data.error === 'ACCESS_CODE_IMMUTABLE', 'спецкод преподавателя нельзя изменить через API');
  response = await admin.patch(`/api/admin/staff/${teacherId}`, { isActive: false });
  check(response.status === 200 && response.data.user.isActive === false && response.data.user.accessCode === teacherCode, 'деактивация преподавателя не меняет и не обнуляет спецкод');

  const inactiveClient = new Client();
  response = await inactiveClient.post('/api/staff/login', { code: teacherCode });
  check(response.status === 401, 'деактивированный преподаватель не может войти');
  response = await admin.patch(`/api/admin/staff/${teacherId}`, { isActive: true });
  check(response.status === 200 && response.data.user.isActive === true && response.data.user.accessCode === teacherCode, 'повторная активация сохраняет тот же спецкод');
  teacherClient = new Client();
  response = await teacherClient.post('/api/staff/login', { code: teacherCode });
  check(response.status === 200 && response.data.user.role === 'TEACHER', 'преподаватель входит по прежнему постоянному коду');

  response = await teacherClient.get('/api/admin/staff');
  check(response.status === 403 && response.data.error === 'FORBIDDEN', 'преподавателю закрыт список сотрудников');
  response = await teacherClient.get('/api/admin/content');
  check(response.status === 403, 'преподавателю закрыт полный редактор контента');
  response = await teacherClient.raw('GET', '/api/admin/export.xlsx');
  check(response.status === 403, 'преподавателю закрыт экспорт Excel');
  response = await teacherClient.put('/api/admin/event', { title: 'x', eventAt: null, nextEventAt: null, isActive: true });
  check(response.status === 403, 'преподавателю запрещено менять сроки мероприятия');
  response = await teacherClient.get('/api/staff/codes');
  check(response.status === 200 && Array.isArray(response.data.codes), 'преподавателю доступен список своих кодов');
  response = await teacherClient.get('/api/staff/stats');
  check(response.status === 200 && response.data.stations.length === 5, 'преподавателю доступна сводка по станциям');

  section('Генерация кодов станций и TTL');
  response = await admin.post('/api/staff/codes', { stationId: 'station-official' });
  check(response.status === 201 && /^\d{6}$/.test(response.data.code), 'админ сгенерировал шестизначный код официальной части');
  const officialCode = response.data;
  const ttlMs = new Date(officialCode.expiresAt).getTime() - new Date(officialCode.createdAt).getTime();
  check(ttlMs === 30 * 60 * 1000, 'TTL кода станции ровно 30 минут (1 800 000 мс)');
  check(String(officialCode.qrDataUrl).startsWith('data:image/png;base64,'), 'QR-код возвращается как PNG data URL');

  response = await teacherClient.post('/api/staff/codes', { stationId: 'station-workshop-1' });
  check(response.status === 201 && /^\d{6}$/.test(response.data.code), 'преподаватель сгенерировал код мастер-класса 1');
  const teacherGenerated = response.data;
  response = await teacherClient.get('/api/staff/codes');
  check(response.data.codes.some((c) => c.id === teacherGenerated.id), 'преподаватель видит свой код в списке');
  response = await admin.get('/api/staff/codes');
  check(!response.data.codes.some((c) => c.id === teacherGenerated.id) && response.data.codes.some((c) => c.id === officialCode.id), 'каждый сотрудник видит только свои коды');

  response = await admin.post('/api/staff/codes', { stationId: 'station-workshop-2' });
  const workshop2Code = response.data;
  check(response.status === 201 && /^\d{6}$/.test(workshop2Code.code), 'сгенерирован код мастер-класса 2');
  response = await admin.post('/api/staff/codes', { stationId: 'station-vk' });
  check(response.status === 400 && response.data.error === 'STATION_NOT_CODE', 'для станции-ссылки код не генерируется');

  response = await admin.post('/api/staff/codes', { stationId: 'station-official' });
  const expiredCode = response.data;
  expiredCodeId = expiredCode.id;
  await prisma.code.update({ where: { id: expiredCode.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });

  section('Участники, прогресс и повторное использование кода');
  p1 = new Client();
  response = await p1.post('/api/participant/session', {});
  check(response.status === 201 && /^S[A-HJ-NP-Z2-9]{7}$/.test(response.data.session.code), 'первый вход автоматически создаёт код сессии SXXXXXXX');
  p1Code = response.data.session.code;
  const initialTtl = new Date(response.data.session.expiresAt).getTime() - new Date(response.data.session.createdAt).getTime();
  check(Math.abs(initialTtl - 14 * 24 * 3600 * 1000) < 2000, 'без даты следующего мероприятия код живёт 14 дней');
  check(response.data.totalStations === 5 && response.data.completedCount === 0, 'прогресс нового участника 0 из 5');
  check([...p1.cookies.keys()].includes('cq_session'), 'код сессии сохранён в httpOnly cookie');
  response = await p1.get('/api/participant/me');
  check(response.status === 200 && response.data.session.code === p1Code, 'GET /me возвращает ту же сессию');

  response = await p1.post('/api/participant/complete', { code: officialCode.code, method: 'manual' });
  check(response.status === 200 && response.data.stationName === 'Официальная часть' && response.data.alreadyCompleted === false, 'код официальной части засчитан');
  check(response.data.state.completedCount === 1 && response.data.state.progress[0].method === 'manual', 'прогресс участника стал 1/5, способ ввода сохранён');
  response = await p1.post('/api/participant/complete', { code: officialCode.code, method: 'qr' });
  check(response.status === 200 && response.data.alreadyCompleted === true && response.data.state.completedCount === 1, 'повторный код тем же участником идемпотентен');
  response = await p1.post('/api/participant/complete', { code: expiredCode.code, method: 'manual' });
  check(response.status === 410 && response.data.error === 'CODE_EXPIRED', 'просроченный код станции отклоняется (410 CODE_EXPIRED)');
  let unusedCode = '000000';
  while (await prisma.code.findUnique({ where: { code: unusedCode } })) {
    unusedCode = String((Number(unusedCode) + 1) % 1000000).padStart(6, '0');
  }
  response = await p1.post('/api/participant/complete', { code: unusedCode, method: 'manual' });
  check(response.status === 400 && response.data.error === 'CODE_INVALID', 'несуществующий код отклоняется (400 CODE_INVALID)');
  response = await p1.post('/api/participant/complete-link', { slug: 'official' });
  check(response.status === 404, 'ссылкой нельзя засчитать станцию с кодом');

  p2 = new Client();
  response = await p2.post('/api/participant/session', {});
  check(response.status === 201, 'второй участник получил собственную сессию');
  const p2Code = response.data.session.code;
  response = await p2.post('/api/participant/complete', { code: officialCode.code, method: 'qr' });
  check(response.status === 200 && response.data.state.completedCount === 1, 'тот же код станции может использовать второй участник в пределах TTL');
  response = await admin.get('/api/staff/codes');
  const officialAfter = response.data.codes.find((c) => c.id === officialCode.id);
  check(Boolean(officialAfter) && officialAfter.useCount >= 2 && officialAfter.isUsed === true, 'использование кода учитывается (useCount ≥ 2), но не блокирует других участников');

  response = await p2.post('/api/participant/complete', { code: teacherGenerated.code, method: 'manual' });
  check(response.status === 200 && response.data.state.completedCount === 2, 'второй участник засчитал мастер-класс 1');
  response = await p2.post('/api/participant/complete', { code: workshop2Code.code, method: 'qr' });
  check(response.status === 200 && response.data.state.completedCount === 3, 'второй участник засчитал мастер-класс 2');
  response = await p2.post('/api/participant/complete-link', { slug: 'vk' });
  check(response.status === 200 && response.data.state.completedCount === 4 && response.data.alreadyCompleted === false, 'переход в ВК засчитывает этап 4');
  response = await p2.post('/api/participant/complete-link', { slug: 'vk' });
  check(response.status === 200 && response.data.alreadyCompleted === true && response.data.state.completedCount === 4, 'повторный переход по ссылке не удваивает этап');
  response = await p2.post('/api/participant/complete-link', { slug: 'max' });
  check(response.status === 200 && response.data.state.completedAll === true && response.data.state.completedCount === 5, 'переход в MAX завершает все 5 этапов');
  check(response.data.linkUrl === 'https://max.ru/id7729050901_gos9', 'API подтверждает корректную ссылку MAX');

  response = await admin.get(`/api/staff/participants/${p2Code}`);
  check(response.status === 200 && response.data.completedAll === true && response.data.completedCount === 5, 'администратор видит завершённый маршрут по коду сессии');
  response = await teacherClient.get(`/api/staff/participants/${p2Code}`);
  check(response.status === 200 && response.data.completedCount === 5, 'преподаватель также может смотреть прогресс любого участника');
  response = await admin.get('/api/staff/participants/SZZZZZZZ');
  check(response.status === 404 && response.data.error === 'INVALID_SESSION', 'несуществующий код сессии отклоняется');

  section('Вход по коду сессии на другом устройстве');
  const p3 = new Client();
  response = await p3.post('/api/participant/session', {});
  const p3OriginalCode = response.data.session.code;
  response = await p3.post('/api/participant/login', { code: p1Code });
  check(response.status === 200 && response.data.session.code === p1Code && response.data.completedCount === 1, 'вход по коду подтягивает существующую сессию и прогресс');
  check(response.data.session.code !== p3OriginalCode, 'это именно переключение на существующую сессию, а не новая');
  response = await p3.get('/api/participant/me');
  check(response.data.session.code === p1Code, 'после входа cookie устройства указывает на исходную сессию');
  response = await p1.get('/api/participant/me');
  check(response.status === 200 && response.data.session.code === p1Code, 'первое устройство сохраняет доступ к сессии');
  response = await p3.post('/api/participant/login', { code: 'SZZZZZZ2' });
  check(response.status === 401 && response.data.error === 'INVALID_SESSION', 'неверный код сессии отклоняется');
  response = await p3.post('/api/participant/login', { code: p1Code });
  check(response.status === 200, 'успешный вход сбрасывает счётчик неудачных попыток');

  section('Контент: редактирование без перезаписывания ТЗ');
  response = await admin.put('/api/admin/directions/direction-economics', {
    title: `${originalContent.directions[0].title} (E2E)`,
    description: originalContent.directions[0].description,
  });
  check(response.status === 200 && response.data.direction.title.endsWith('(E2E)'), 'название направления редактируется');
  response = await new Client().get('/api/content');
  check(response.data.directions[0].title.endsWith('(E2E)'), 'изменение направления сразу видно публичному API');
  response = await admin.put('/api/admin/directions/direction-economics', {
    title: originalContent.directions[0].title,
    description: originalContent.directions[0].description,
  });
  check(response.status === 200 && !response.data.direction.title.endsWith('(E2E)'), 'название направления восстановлено');

  const newProgram = {
    directionId: 'direction-service',
    code: '99.99.99',
    title: 'E2E тестовая программа',
    qualification: 'Тестировщик',
    extraQualification: 'Контролёр качества | Наставник',
    duration9: '1 год',
    budget9: 1,
    paid9: 2,
    duration11: null,
    budget11: null,
    paid11: null,
    price: 1000,
    sortOrder: 99,
    isActive: true,
  };
  response = await admin.post('/api/admin/programs', newProgram);
  check(response.status === 201 && response.data.program.id, 'администратор добавляет программу');
  const tempProgramId = response.data.program.id;
  response = await new Client().get('/api/content');
  check(response.data.directions.reduce((sum, d) => sum + d.programs.length, 0) === 13, 'новая программа появляется у участников');
  response = await admin.put(`/api/admin/programs/${tempProgramId}`, { ...newProgram, title: 'E2E тестовая программа (обновлено)' });
  check(response.status === 200 && response.data.program.title.includes('обновлено'), 'программа редактируется');
  response = await admin.delete(`/api/admin/programs/${tempProgramId}`);
  check(response.status === 200, 'программа удаляется');
  response = await new Client().get('/api/content');
  check(response.data.directions.reduce((sum, d) => sum + d.programs.length, 0) === 12, 'после удаления снова 12 программ');

  const editedSchedule = {
    title: originalContent.schedule.title,
    caption: `${originalContent.schedule.caption || 'День открытых дверей'} · E2E`,
    text: 'Первая строка расписания.\nВторая строка расписания.',
    imageUrl: originalContent.schedule.imageUrl,
  };
  response = await admin.put('/api/admin/schedule', editedSchedule);
  check(response.status === 200 && response.data.schedule.caption.endsWith('· E2E'), 'расписание (текст и подпись) редактируется');
  response = await new Client().get('/api/content');
  check(response.data.schedule.text.includes('Вторая строка') && response.data.schedule.caption.endsWith('· E2E'), 'обновлённое расписание видно участникам');
  response = await admin.put('/api/admin/schedule', {
    title: originalContent.schedule.title,
    caption: originalContent.schedule.caption || '',
    text: originalContent.schedule.text || '',
    imageUrl: originalContent.schedule.imageUrl,
  });
  check(response.status === 200, 'исходные данные расписания восстановлены');
  response = await admin.put('/api/admin/schedule', { ...editedSchedule, imageUrl: 'https://evil.example/image.png' });
  check(response.status === 400, 'внешний URL изображения расписания отклоняется');

  section('Сроки мероприятия, отсечка за 12 часов и флаг активности');
  response = await admin.get('/api/admin/content');
  let currentEvent = response.data.event;
  const cutoff13h = new Date(Date.now() + 13 * 3600 * 1000).toISOString();
  response = await admin.put('/api/admin/event', {
    title: currentEvent.title,
    eventAt: currentEvent.eventAt,
    nextEventAt: cutoff13h,
    isActive: true,
  });
  check(response.status === 200 && response.data.updatedSessionCount >= 3, 'при смене даты следующего мероприятия сроки сессий пересчитываются');
  response = await p1.get('/api/participant/me');
  const cutoffMs = new Date(cutoff13h).getTime() - 12 * 3600 * 1000;
  check(response.status === 200 && Math.abs(new Date(response.data.session.expiresAt).getTime() - cutoffMs) < 1500, 'срок сессии стал равен «за 12 часов до следующего мероприятия»');
  response = await admin.put('/api/admin/event', {
    title: currentEvent.title,
    eventAt: currentEvent.eventAt,
    nextEventAt: null,
    isActive: true,
  });
  check(response.status === 200, 'дату следующего мероприятия можно убрать');
  response = await p1.get('/api/participant/me');
  check(response.status === 200 && new Date(response.data.session.expiresAt).getTime() > Date.now() + 13 * 24 * 3600 * 1000, 'после сброса даты срок снова 14 дней');
  const currentEventBeforePause = (await admin.get('/api/admin/content')).data.event;

  response = await admin.put('/api/admin/event', {
    title: currentEventBeforePause.title,
    eventAt: currentEventBeforePause.eventAt,
    nextEventAt: null,
    isActive: false,
  });
  check(response.status === 200 && response.data.event.isActive === false, 'администратор может приостановить мероприятие');
  response = await new Client().post('/api/participant/session', {});
  check(response.status === 423 && response.data.error === 'EVENT_INACTIVE', 'при неактивном мероприятии новая сессия не создаётся');
  response = await p1.post('/api/participant/complete-link', { slug: 'max' });
  check(response.status === 423 && response.data.error === 'EVENT_INACTIVE', 'при неактивном мероприятии этапы не засчитываются');
  response = await p1.get('/api/participant/me');
  check(response.status === 200 && response.data.event.isActive === false, 'участник может просматривать свой прогресс при приостановке');
  response = await admin.put('/api/admin/event', {
    title: currentEventBeforePause.title,
    eventAt: currentEventBeforePause.eventAt,
    nextEventAt: null,
    isActive: true,
  });
  check(response.status === 200 && response.data.event.isActive === true, 'мероприятие снова активировано');
  response = await p1.post('/api/participant/complete-link', { slug: 'max' });
  check(response.status === 200 && response.data.state.completedCount === 2, 'после возобновления этапы снова засчитываются');

  // Добираем оставшиеся этапы первому участнику для проверки «все 5».
  response = await p1.post('/api/participant/complete', { code: teacherGenerated.code, method: 'manual' });
  check(response.status === 200 && response.data.state.completedCount === 3, 'первый участник засчитал мастер-класс 1');
  response = await p1.post('/api/participant/complete', { code: workshop2Code.code, method: 'manual' });
  check(response.status === 200 && response.data.state.completedCount === 4, 'первый участник засчитал мастер-класс 2');
  response = await p1.post('/api/participant/complete-link', { slug: 'vk' });
  check(response.status === 200 && response.data.state.completedAll === true, 'первый участник прошёл все 5 этапов');
  p1Code = (await p1.get('/api/participant/me')).data.session.code;

  section('Аналитика и Excel-экспорт');
  response = await admin.get('/api/staff/stats');
  const statsBeforeCleanup = response.data;
  check(statsBeforeCleanup.registered >= 4 && statsBeforeCleanup.completedAll >= 2, 'сводка учитывает уникальных участников и прошедших все 5 этапов');
  const officialStat = statsBeforeCleanup.stations.find((s) => s.slug === 'official');
  check(officialStat.completed >= 2 && officialStat.enteredCodes >= 2, 'сводка считает прохождения и вводы кодов по станции');
  response = await admin.raw('GET', '/api/admin/export.xlsx');
  check(response.status === 200 && (response.headers.get('content-type') || '').includes('spreadsheetml.sheet'), 'Excel-файл отдаётся с корректным MIME-типом');
  check(response.buffer.length > 9000, 'Excel-файл не пустой');
  const exportPath = path.join(ARTIFACTS, 'api-export.xlsx');
  fs.writeFileSync(exportPath, response.buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.buffer);
  const sheetNames = workbook.worksheets.map((ws) => ws.name);
  check(
    sheetNames.length === 6 &&
      ['Дашборд', 'Сводка', 'Участники', 'Детально по этапам', 'Схема маршрута', 'События'].every((name) => sheetNames.includes(name)),
    'Excel содержит 6 листов: дашборд, сводка, участники, детализация, схема маршрута и события',
  );
  const dashboardSheet = workbook.getWorksheet('Дашборд');
  check(Boolean(dashboardSheet) && dashboardSheet.getImages().length >= 2, 'на листе «Дашборд» встроены две диаграммы (столбчатая и кольцевая)');
  const routeSheet = workbook.getWorksheet('Схема маршрута');
  const routeCells = [];
  routeSheet.eachRow((row) => row.eachCell((cell) => routeCells.push(String(cell.value ?? ''))));
  check(
    routeCells.some((v) => v.includes('СТАРТ')) &&
      routeCells.some((v) => v.includes('МЕРЧ')) &&
      routeCells.some((v) => v.includes('Официальная часть')) &&
      routeCells.includes('→'),
    'лист «Схема маршрута» содержит карту этапов со стрелками от старта к мерчу',
  );
  check(workbook.worksheets.length === 6, 'в книге ровно шесть листов');
  const summarySheet = workbook.getWorksheet('Сводка');
  const findSummaryRow = (label) => {
    let found = null;
    summarySheet.eachRow((row) => {
      if (norm(row.getCell(1).value) === label) found = row;
    });
    return found;
  };
  const registeredValue = findSummaryRow('Зарегистрировано участников (уникальных кодов сессий)')?.getCell(4).value;
  const allFiveValue = findSummaryRow('Прошли все 5 этапов')?.getCell(4).value;
  check(registeredValue === statsBeforeCleanup.registered, 'в «Сводке» верное число зарегистрированных участников');
  check(allFiveValue === statsBeforeCleanup.completedAll, 'в «Сводке» верное число прошедших все 5 этапов');
  const participantsSheet = workbook.getWorksheet('Участники');
  const participantValues = [];
  participantsSheet.eachRow((row) => row.eachCell((cell) => participantValues.push(String(cell.value ?? ''))));
  check(participantValues.includes(p1Code), 'в листе «Участники» есть код первого участника');
  const detailSheet = workbook.getWorksheet('Детально по этапам');
  const detailValues = [];
  detailSheet.eachRow((row) => row.eachCell((cell) => detailValues.push(String(cell.value ?? ''))));
  check(detailValues.some((v) => v.includes('Все 5 этапов вместе')) && detailValues.some((v) => v.includes('Официальная часть')), 'лист «Детально по этапам» содержит каждый этап и итог «все вместе»');
  const allCellStrings = [];
  for (const ws of workbook.worksheets) ws.eachRow((row) => row.eachCell((cell) => allCellStrings.push(String(cell.value ?? ''))));
  check(!allCellStrings.some((v) => v.includes(ADMIN_CODE) || v.includes(teacherCode)), 'спецкоды сотрудников не попадают в Excel-выгрузку');
  const eventsSheet = workbook.getWorksheet('События');
  check(eventsSheet.rowCount > 20, 'лист «События» содержит факты заходов и прохождения этапов');

  section('Фоновая очистка (cron)');
  cleanupSession = new Client();
  response = await cleanupSession.post('/api/participant/session', {});
  check(response.status === 201, 'создана отдельная сессия для проверки очистки');
  const cleanupSessionId = response.data.session.id;
  await prisma.participantSession.update({ where: { id: cleanupSessionId }, data: { expiresAt: new Date(Date.now() - 60_000) } });
  response = await cleanupSession.get('/api/participant/me');
  check(response.status === 404, 'сессия с истёкшим сроком сразу перестаёт открываться');
  const waitSeconds = (60 - new Date().getSeconds()) % 60 + 3;
  console.log(`  … ждём запуск cron-очистки (${waitSeconds} сек.)`);
  await sleep(waitSeconds * 1000);
  let cleanedCode = null;
  let cleanedSession = null;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    cleanedCode = await prisma.code.findUnique({ where: { id: expiredCodeId } });
    cleanedSession = await prisma.participantSession.findUnique({ where: { id: cleanupSessionId } });
    if (cleanedCode?.deletedAt && cleanedSession?.deletedAt) break;
    await sleep(1000);
  }
  check(Boolean(cleanedCode?.deletedAt), 'cron очистил просроченный код станции (soft-delete)');
  check(Boolean(cleanedSession?.deletedAt) && cleanedSession?.isActive === false, 'cron очистил истёкшую сессию участника и отключил её');
  const adminUserAfterCleanup = await prisma.user.findFirst({ where: { role: 'ADMIN' } });
  const teacherAfterCleanup = await prisma.user.findUnique({ where: { id: teacherId } });
  check(Boolean(adminUserAfterCleanup?.accessCode) && adminUserAfterCleanup.id && Boolean(teacherAfterCleanup?.accessCode) && teacherAfterCleanup.accessCode === teacherCode, 'очистка не удалила и не обнулила спецкоды администратора и преподавателя');
  response = await admin.get('/api/staff/me');
  check(response.status === 200, 'администратор остаётся в панели после фоновой очистки');
  response = await admin.get('/api/health');
  check(response.status === 200 && Boolean(response.data.lastCleanupAt), 'health сообщает время последней очистки');

  section('Rate-limit и блокировка перебора');
  // Отдельный loopback-адрес, чтобы не заблокировать основной IP тестового сценария.
  // Адрес случайный при каждом запуске: блокировка хранится в памяти API 15 минут.
  const randomLoopback = () =>
    `127.${1 + Math.floor(Math.random() * 220)}.${1 + Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  const staffLocalAddress = randomLoopback();
  let participantLocalAddress = randomLoopback();
  while (participantLocalAddress === staffLocalAddress) participantLocalAddress = randomLoopback();
  let lastResponse = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    lastResponse = await rawHttp({ localAddress: staffLocalAddress, urlPath: '/api/staff/login', body: { code: `WRONG-CODE-${attempt}` } });
    if (attempt < 5) check(lastResponse.status === 401 && lastResponse.data.details.attemptsRemaining === 5 - attempt, `неверный спецкод: попытка ${attempt}, осталось ${5 - attempt}`);
  }
  check(lastResponse.status === 429 && lastResponse.data.error === 'RATE_LIMITED', 'после 5 неверных спецкодов вход блокируется (429 RATE_LIMITED)');
  const blockedAdmin = await rawHttp({ localAddress: staffLocalAddress, urlPath: '/api/staff/login', body: { code: ADMIN_CODE } });
  check(blockedAdmin.status === 429 && Number(blockedAdmin.headers['retry-after']) > 0, 'даже верный спецкод временно отклоняется с заблокированного адреса; есть Retry-After');
  check((await admin.get('/api/staff/me')).status === 200, 'блокировка одного IP не затрагивает уже авторизованных сотрудников');

  const badCodes = ['SZZZZZZ2', 'SZZZZZZ3', 'SZZZZZZ4', 'SZZZZZZ5', 'SZZZZZZ6'];
  let lastLogin = null;
  for (let index = 0; index < badCodes.length; index += 1) {
    lastLogin = await rawHttp({ localAddress: participantLocalAddress, urlPath: '/api/participant/login', body: { code: badCodes[index] } });
    if (index < badCodes.length - 1) check(lastLogin.status === 401 && lastLogin.data.error === 'INVALID_SESSION', `неверный код сессии: попытка ${index + 1} отклонена`);
  }
  check(lastLogin.status === 429 && lastLogin.data.error === 'RATE_LIMITED', 'после 5 неверных кодов сессии вход по коду блокируется (429)');
  const blockedParticipant = await rawHttp({ localAddress: participantLocalAddress, urlPath: '/api/participant/login', body: { code: p1Code } });
  check(blockedParticipant.status === 429, 'с заблокированного адреса даже верный код сессии временно не принимается');

  section('Итог');
  console.log(`Пройдено проверок: ${passed}; провалено: ${failures.length}`);
  if (failures.length) {
    for (const failure of failures) console.error('  - ' + failure);
    process.exitCode = 1;
  }
  console.log(`Excel-артефакт: ${exportPath}`);
} catch (error) {
  console.error('\nСкрипт остановлен с ошибкой:', error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect().catch(() => undefined);
}
