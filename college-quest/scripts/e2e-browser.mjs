#!/usr/bin/env node
/* Сквозная проверка интерфейса в реальном Chromium (Playwright Core + установленный Chrome). */
import { chromium, request } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const ADMIN_CODE = (process.env.ADMIN_ACCESS_CODE || '').trim().toUpperCase();
if (!ADMIN_CODE) {
  console.error('Не задан ADMIN_ACCESS_CODE в .env — тест не может войти в панель.');
  process.exit(1);
}
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ARTIFACTS = path.resolve(process.env.ARTIFACTS_DIR || 'tests-artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const failures = [];
const consoleErrors = [];
const notes = [];
let stepNo = 0;
const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const hasTextCI = (haystack, needle) => norm(haystack).toLocaleLowerCase('ru-RU').includes(needle.toLocaleLowerCase('ru-RU'));

function ok(condition, message) {
  stepNo += 1;
  if (condition) console.log(`  ✓ ${stepNo}. ${message}`);
  else {
    console.error(`  ✗ ${stepNo}. ${message}`);
    failures.push(message);
  }
}

function attachDiagnostics(page, label) {
  page.on('pageerror', (error) => consoleErrors.push(`[${label}] pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`[${label}] console: ${message.text()}`);
  });
}

async function noHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  ok(metrics.doc <= metrics.viewport + 2 && metrics.body <= metrics.viewport + 2, `${label}: нет горизонтального переполнения (${metrics.doc}/${metrics.viewport})`);
}

async function dismissSplash(page, buttonName = 'Начать маршрут') {
  await page.waitForSelector('.splash', { state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: buttonName, exact: false }).first().click();
  await page.waitForSelector('.splash', { state: 'detached', timeout: 5000 });
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});

try {
  console.log('\n== API: подготовка кода станции ==');
  const api = await request.newContext({ baseURL: BASE_URL });
  const health = await (await api.get('/api/health')).json();
  ok(health.db === 'online', 'PostgreSQL доступна для основного сценария');

  const loginResponse = await api.post('/api/staff/login', { data: { code: ADMIN_CODE } });
  ok(loginResponse.ok(), 'API: вход администратора по спецкоду');
  const codeResponse = await api.post('/api/staff/codes', { data: { stationId: 'station-official' } });
  const stationCode = await codeResponse.json();
  ok(codeResponse.status() === 201 && /^\d{6}$/.test(stationCode.code || ''), 'API: сгенерирован шестизначный код станции');
  ok(String(stationCode.qrDataUrl || '').startsWith('data:image/png;base64,'), 'API: QR сгенерирован как PNG data URL');

  console.log('\n== Участник: мобильный сценарий ==');
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
    permissions: ['camera'],
  });
  const page = await mobile.newPage();
  attachDiagnostics(page, 'participant-mobile');
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.splash');
  await page.screenshot({ path: path.join(ARTIFACTS, '01-splash-mobile.png') });
  await dismissSplash(page);
  await page.waitForSelector('.passport__code', { timeout: 10000 });
  const firstCode = (await page.locator('.passport__code').innerText()).replace(/\s+/g, '');
  ok(/^S[A-HJ-NP-Z2-9]{7}$/.test(firstCode), `участнику автоматически выдан код ${firstCode}`);

  const bodyText = await page.locator('body').innerText();
  ok(hasTextCI(bodyText, 'Добро пожаловать в Колледж Президентской академии!'), 'на странице есть приветственная фраза из ТЗ');
  ok(hasTextCI(bodyText, 'Три направления – один подход: управление, ответственность, системное мышление'), 'заголовок блока 1 совпадает с ТЗ');
  ok(hasTextCI(bodyText, 'Расписание мероприятия'), 'на странице есть блок расписания');
  ok(hasTextCI(bodyText, 'Собирай коды и выигрывай мерч!'), 'на странице есть блок мерча');
  ok(hasTextCI(bodyText, 'Оставь отзыв о мероприятии!'), 'на странице есть блок отзыва');
  ok(hasTextCI(bodyText, 'Чем больше кодов — тем круче подарок!'), 'подзаголовок мерча из ТЗ на месте');
  ok(hasTextCI(bodyText, 'За подарками приходи на информационную стойку в холле.'), 'подсказка о стойке выдачи на месте');
  ok((await page.locator('.direction-card').count()) === 3, 'три направления отрисованы');
  ok((await page.locator('.program').count()) === 12, 'все 12 программ в аккордеонах');
  ok((await page.locator('.stage').count()) === 5, 'пять этапов маршрута');
  const programText = await page.locator('.directions').innerText();
  ok(programText.includes('Бухгалтер') && programText.includes('Кассир') && programText.includes('260 000 ₽'), 'в аккордеоне видны квалификация, рабочая профессия и стоимость');
  const socialLinks = await page.locator('.stage a.btn-stage').evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  ok(socialLinks.includes('https://vk.ru/college_ranepa') && socialLinks.includes('https://max.ru/id7729050901_gos9'), 'ссылки ВК и MAX кликабельны и ведут на сообщества из ТЗ');
  const reviewHref = await page.locator('.feedback-card__actions a').getAttribute('href');
  ok(reviewHref === 'https://yandex.ru/maps/-/CHCTjH5e', 'ссылка отзыва ведёт на Яндекс Карты из ТЗ');
  const html = await page.content();
  ok(!/mc\.yandex\.ru|metrika|utm_source=|utm_medium=|utm_campaign=/i.test(html), 'Яндекс Метрика и UTM-метки отсутствуют');
  await noHorizontalOverflow(page, 'участник 390px');

  // Раскрытие второго аккордеона
  const firstDirectionToggles = page.locator('.direction-card').first().locator('.program__toggle');
  await firstDirectionToggles.nth(1).click();
  await page.waitForTimeout(250);
  ok((await firstDirectionToggles.nth(1).getAttribute('aria-expanded')) === 'true', 'аккордеон программы раскрывается');
  ok((await page.locator('.direction-card').first().locator('.program__panel').count()) === 2, 'раскрыты две карточки программ');

  await page.getByRole('button', { name: 'Мой код', exact: false }).click();
  await page.waitForSelector('.session-modal');
  const modalCode = (await page.locator('.session-modal .session-code').innerText()).replace(/\s+/g, '');
  ok(modalCode === firstCode, 'в паспорте показан тот же код сессии');
  const qrSrc = await page.locator('.session-ticket__qr img').getAttribute('src');
  ok(Boolean(qrSrc && qrSrc.startsWith('data:image/png;base64,')), 'QR-код сессии сгенерирован в приложении');
  await page.locator('.session-modal .modal-close').click();
  await page.waitForSelector('.session-modal', { state: 'detached' });

  // Прохождение станции через ручной ввод
  await page.locator('.hero__actions button.btn-primary').click();
  await page.waitForSelector('.scanner-modal');
  await page.getByRole('tab', { name: /Ввести цифровой код/ }).click();
  await page.locator('.input--station-code').fill(stationCode.code);
  await page.getByRole('button', { name: 'Засчитать этап' }).click();
  await page.waitForSelector('.scan-success', { timeout: 10000 });
  const successTitle = norm(await page.locator('.scan-success h3').textContent());
  ok(successTitle === 'Официальная часть', 'код станции принят, показан этап «Официальная часть»');
  const countAfter = await page.locator('.scan-success__count b').innerText();
  ok(countAfter === '1', 'после первого кода прогресс равен 1');
  await page.screenshot({ path: path.join(ARTIFACTS, '02-scan-success-mobile.png') });
  await page.getByRole('button', { name: 'Продолжить маршрут' }).click();
  await page.waitForSelector('.scanner-modal', { state: 'detached' });
  ok((await page.locator('.header-passport-btn__count').innerText()) === '1/5', 'шапка показывает прогресс 1/5');
  ok((await page.locator('.stage').first().getAttribute('class'))?.includes('is-done'), 'первый этап отмечен как засчитанный');

  // Повторное сканирование того же кода идемпотентно
  await page.locator('.hero__actions button.btn-primary').click();
  await page.getByRole('tab', { name: /Ввести цифровой код/ }).click();
  await page.locator('.input--station-code').fill(stationCode.code);
  await page.getByRole('button', { name: 'Засчитать этап' }).click();
  await page.waitForSelector('.scan-success');
  ok(hasTextCI(await page.locator('.scan-success .eyebrow').textContent(), 'Уже было засчитано'), 'повторный код не увеличивает прогресс');
  ok((await page.locator('.scan-success__count b').innerText()) === '1', 'повторное сканирование сохраняет 1/5');
  await page.getByRole('button', { name: 'Продолжить маршрут' }).click();
  await page.waitForSelector('.scanner-modal', { state: 'detached' });
  await page.screenshot({ path: path.join(ARTIFACTS, '03-participant-mobile.png'), fullPage: true });

  console.log('\n== Участник: вход по коду на другом устройстве ==');
  const secondMobile = await browser.newContext({
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  });
  const page2 = await secondMobile.newPage();
  attachDiagnostics(page2, 'participant-second');
  await page2.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await dismissSplash(page2);
  await page2.waitForSelector('.passport__code', { timeout: 10000 });
  const autoSecondCode = (await page2.locator('.passport__code').innerText()).replace(/\s+/g, '');
  ok(autoSecondCode !== firstCode, 'второе устройство сначала получило собственную сессию');
  await page2.getByRole('button', { name: 'Мой код', exact: false }).click();
  await page2.waitForSelector('.session-modal');
  await page2.locator('.session-login__form .input--code').fill(firstCode);
  await page2.locator('.session-login__form button[type="submit"]').click();
  await page2.waitForSelector('.session-modal', { state: 'detached', timeout: 10000 });
  const switchedCode = (await page2.locator('.passport__code').innerText()).replace(/\s+/g, '');
  ok(switchedCode === firstCode, 'вход по коду переключил устройство на существующую сессию');
  await page2.waitForTimeout(350);
  ok((await page2.locator('.header-passport-btn__count').innerText()) === '1/5', 'прогресс 1/5 подтянулся на втором устройстве');
  ok((await page2.locator('.stage').first().getAttribute('class'))?.includes('is-done'), 'первый этап на втором устройстве отмечен');
  await noHorizontalOverflow(page2, 'участник 360px');

  console.log('\n== Камера: встроенный сканер ==');
  await page2.locator('.hero__actions button.btn-primary').click();
  await page2.waitForSelector('.scanner-modal');
  await page2.waitForTimeout(2500);
  const cameraState = await page2.evaluate(() => ({
    video: Boolean(document.querySelector('.qr-camera video')),
    cameraError: document.querySelector('.scanner-modal .alert--error')?.textContent || null,
  }));
  notes.push(`Камера в headless Chromium: video=${cameraState.video}, error=${cameraState.cameraError || 'нет'}`);
  ok(cameraState.video || Boolean(cameraState.cameraError), 'сканер запускает камеру либо показывает понятную инструкцию при её недоступности');
  await page2.screenshot({ path: path.join(ARTIFACTS, '04-qr-camera-mobile.png') });
  await page2.locator('.scanner-modal .modal-close').click();
  await page2.waitForSelector('.scanner-modal', { state: 'detached' });

  console.log('\n== Администратор: десктоп ==');
  const adminDesktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ru-RU', acceptDownloads: true });
  const admin = await adminDesktop.newPage();
  attachDiagnostics(admin, 'admin-desktop');
  await admin.goto(`${BASE_URL}/admin/login`, { waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('.admin-login');
  await admin.screenshot({ path: path.join(ARTIFACTS, '05-admin-login-desktop.png'), fullPage: true });
  await admin.locator('.input--staff-code').fill(ADMIN_CODE);
  await admin.getByRole('button', { name: /Войти в панель/ }).click();
  await admin.waitForURL('**/admin', { timeout: 10000 });
  await admin.waitForSelector('.admin-shell');
  await admin.waitForSelector('.overview-hero');
  ok((await admin.locator('.admin-nav__item').count()) === 6, 'администратору доступны 6 разделов панели');
  ok(hasTextCI(await admin.locator('.overview-hero h2').textContent(), 'День открытых дверей'), 'обзор открывается и показывает мероприятие');
  await admin.screenshot({ path: path.join(ARTIFACTS, '06-admin-overview-desktop.png'), fullPage: true });
  await noHorizontalOverflow(admin, 'админка 1440px');

  // Скачивание Excel
  const [download] = await Promise.all([
    admin.waitForEvent('download', { timeout: 20000 }),
    admin.getByRole('button', { name: /Скачать Excel/ }).first().click(),
  ]);
  const downloadedPath = path.join(ARTIFACTS, 'export.xlsx');
  await download.saveAs(downloadedPath);
  ok(/\.xlsx$/i.test(download.suggestedFilename()) && fs.statSync(downloadedPath).size > 8000, `Excel-выгрузка скачана (${download.suggestedFilename()}, ${fs.statSync(downloadedPath).size} байт)`);

  // Коды
  await admin.locator('.admin-nav__item', { hasText: 'Коды станций' }).click();
  await admin.waitForSelector('.codes-tab');
  await admin.locator('.station-option', { hasText: 'Мастер-класс 1' }).click();
  await admin.getByRole('button', { name: /Сгенерировать код на 30 минут/ }).click();
  await admin.waitForSelector('.code-big');
  const adminCodeText = await admin.locator('.code-big').innerText();
  ok(/^\d{3}\s\d{3}$/.test(adminCodeText.replace(/\u00A0/g, ' ')), 'в панели сгенерирован новый код и показан QR');
  const previewQr = await admin.locator('.code-preview__qr img').getAttribute('src');
  ok(Boolean(previewQr && previewQr.startsWith('data:image/png;base64,')), 'QR нового кода отображается в панели');
  await admin.screenshot({ path: path.join(ARTIFACTS, '07-admin-codes-desktop.png'), fullPage: true });

  // Участники
  await admin.locator('.admin-nav__item', { hasText: 'Участники' }).click();
  await admin.waitForSelector('.participants-tab');
  await admin.locator('.participant-search .input').fill(firstCode);
  await admin.getByRole('button', { name: /Показать/ }).click();
  await admin.waitForSelector('.participant-result');
  const resultScore = await admin.locator('.participant-result__score b').innerText();
  ok(resultScore.replace(/\s+/g, '') === '1/5', 'администратор видит прогресс участника по коду сессии (1/5)');
  ok((await admin.locator('.participant-stage').first().getAttribute('class'))?.includes('is-done'), 'в просмотре участника первый этап отмечен');
  await admin.screenshot({ path: path.join(ARTIFACTS, '08-admin-participant-desktop.png'), fullPage: true });

  // Контент: редактирование и возврат значения
  await admin.locator('.admin-nav__item', { hasText: 'Контент' }).click();
  await admin.waitForSelector('.programs-editor');
  ok((await admin.locator('.content-subnav__btn').count()) === 4, 'в редакторе контента четыре раздела');
  await admin.getByRole('tab', { name: 'Мерч', exact: true }).click();
  await admin.waitForSelector('.block-editor');
  const prizeInput = admin.getByLabel('Где получить подарок');
  const originalPrize = await prizeInput.inputValue();
  await prizeInput.fill(`${originalPrize} `);
  const [saveMerchResponse] = await Promise.all([
    admin.waitForResponse((response) => response.url().includes('/api/admin/content/merch') && response.request().method() === 'PUT'),
    admin.getByRole('button', { name: /Сохранить мерч/ }).click(),
  ]);
  ok(saveMerchResponse.ok(), 'изменение блока мерча сохраняется через админку');
  await admin.waitForFunction(() => document.body.innerText.includes('Мерч обновлён'));
  await prizeInput.fill(originalPrize);
  const [restoreMerchResponse] = await Promise.all([
    admin.waitForResponse((response) => response.url().includes('/api/admin/content/merch') && response.request().method() === 'PUT'),
    admin.getByRole('button', { name: /Сохранить мерч/ }).click(),
  ]);
  ok(restoreMerchResponse.ok(), 'исходный текст блока мерча возвращён');

  await admin.getByRole('tab', { name: 'Расписание' }).click();
  await admin.waitForSelector('.schedule-editor');
  const scheduleLoaded = await admin.locator('.schedule-editor__preview img').evaluate((img) => img.complete && img.naturalWidth > 0);
  ok(scheduleLoaded, 'в редакторе расписания загружен предпросмотр изображения');
  await admin.screenshot({ path: path.join(ARTIFACTS, '09-admin-schedule-desktop.png'), fullPage: true });

  await admin.getByRole('tab', { name: 'Направления и программы' }).click();
  await admin.waitForSelector('.direction-editor');
  await admin.locator('.direction-editor').first().getByRole('button', { name: /Добавить программу/ }).click();
  await admin.waitForSelector('.program-modal');
  ok((await admin.locator('.program-modal .program-form__section').count()) === 4, 'форма программы содержит все блоки полей');
  await admin.locator('.program-modal .modal-close').click();
  await admin.waitForSelector('.program-modal', { state: 'detached' });

  // Команда
  await admin.locator('.admin-nav__item', { hasText: 'Команда' }).click();
  await admin.waitForSelector('.staff-tab');
  ok((await admin.locator('.staff-list .staff-row--admin').count()) >= 1, 'в команде отображается защищённая учётная запись администратора');
  await admin.screenshot({ path: path.join(ARTIFACTS, '10-admin-staff-desktop.png'), fullPage: true });

  // Мероприятие
  await admin.locator('.admin-nav__item', { hasText: 'Мероприятие' }).click();
  await admin.waitForSelector('.event-tab');
  ok(await admin.locator('.active-toggle input[type=checkbox]').isChecked(), 'переключатель активности мероприятия включён');
  const titleField = await admin.getByLabel('Название мероприятия').inputValue();
  ok(titleField.length > 0, 'в настройках сроков отображается название мероприятия');
  await admin.screenshot({ path: path.join(ARTIFACTS, '11-admin-event-desktop.png'), fullPage: true });

  console.log('\n== Админка: мобильная версия ==');
  const storage = await adminDesktop.storageState();
  const adminMobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
    storageState: storage,
  });
  const adminMob = await adminMobile.newPage();
  attachDiagnostics(adminMob, 'admin-mobile');
  await adminMob.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
  await adminMob.waitForSelector('.overview-hero');
  await adminMob.waitForSelector('.admin-menu-btn');
  ok(await adminMob.locator('.admin-menu-btn').isVisible(), 'на мобильном есть кнопка меню');
  await noHorizontalOverflow(adminMob, 'админка 390px');
  await adminMob.locator('.admin-menu-btn').click();
  await adminMob.waitForTimeout(350);
  ok(await adminMob.locator('.admin-sidebar').evaluate((el) => getComputedStyle(el).transform === 'none' || getComputedStyle(el).transform === 'matrix(1, 0, 0, 1, 0, 0)'), 'мобильное меню открывается');
  await adminMob.screenshot({ path: path.join(ARTIFACTS, '12-admin-mobile-menu.png') });
  await adminMob.locator('.admin-nav__item', { hasText: 'Коды станций' }).click();
  await adminMob.waitForSelector('.codes-tab');
  await adminMob.waitForTimeout(300);
  await noHorizontalOverflow(adminMob, 'админка-коды 390px');
  await adminMob.screenshot({ path: path.join(ARTIFACTS, '13-admin-codes-mobile.png'), fullPage: true });

  console.log('\n== Планшет и десктоп участника ==');
  for (const width of [768, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 1000 }, locale: 'ru-RU', permissions: ['camera'] });
    const p = await ctx.newPage();
    attachDiagnostics(p, `participant-${width}`);
    await p.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await dismissSplash(p);
    await p.waitForSelector('.passport__code', { timeout: 10000 });
    await p.waitForTimeout(350);
    await noHorizontalOverflow(p, `участник ${width}px`);
    await p.screenshot({ path: path.join(ARTIFACTS, `14-participant-${width}.png`), fullPage: true });
    await ctx.close();
  }

  await api.dispose();
  await mobile.close();
  await secondMobile.close();
  await adminDesktop.close();
  await adminMobile.close();
  await browser.close();

  console.log('\n== Итог ==');
  for (const note of notes) console.log('  • ' + note);
  // 404 от /api/participant/me до автосоздания сессии и 401 от /api/staff/me на странице входа — ожидаемые проверки.
  const unexpectedConsoleErrors = [...new Set(consoleErrors)].filter(
    (line) => !/Failed to load resource: the server responded with a status of (401|404)/.test(line),
  );
  if (unexpectedConsoleErrors.length > 0) {
    console.log('\nОшибки консоли браузера:');
    for (const error of unexpectedConsoleErrors) console.log('  - ' + error);
  }
  if (failures.length > 0) {
    console.error(`\nПРОВАЛЕНО проверок: ${failures.length}`);
    for (const failure of failures) console.error('  - ' + failure);
    process.exitCode = 1;
  } else {
    console.log(`\nВсе ${stepNo} проверок прошли успешно. Артефакты: ${ARTIFACTS}`);
  }
  if (unexpectedConsoleErrors.length > 0) process.exitCode = 1;
} catch (error) {
  console.error('\nСкрипт остановлен с ошибкой:', error);
  await browser.close().catch(() => undefined);
  process.exit(1);
}
