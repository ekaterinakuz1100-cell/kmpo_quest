import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { EVENT_ID, repoRoot } from '../config';
import { withStore } from '../ops';
import { getArchiveStore } from '../runtime-store';
import { toPlainRow, type PlainRow } from '../collections';

export interface AnalyticsSnapshot {
  generatedAt: string;
  event: PlainRow | null;
  stations: PlainRow[];
  sessions: PlainRow[];
  progress: PlainRow[];
  codes: PlainRow[];
  events: PlainRow[];
}

export interface StationStat {
  id: string;
  slug: string;
  name: string;
  type: string;
  completed: number;
  enteredCodes: number;
  uniqueCodesUsed: number;
  percent: number;
}

export interface DashboardStats {
  generatedAt: string;
  eventTitle: string;
  registered: number;
  completedAll: number;
  conversionPercent: number;
  totalCompletions: number;
  activeCodes: number;
  appOpens: number;
  failedCodeAttempts: number;
  stations: StationStat[];
}

/** Снимок аналитики. При недоступности БД читается из архива. */
export async function getAnalyticsSnapshot(): Promise<AnalyticsSnapshot> {
  const { data } = await withStore(
    'analytics.snapshot',
    async (client) => {
      const [event, stations, sessions, progress, codes, events] = await Promise.all([
        client.eventSetting.findUnique({ where: { id: EVENT_ID } }),
        client.station.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        client.participantSession.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'asc' } }),
        client.participantProgress.findMany({ where: { deletedAt: null } }),
        client.code.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' } }),
        client.analyticsEvent.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' } }),
      ]);
      const archive = getArchiveStore();
      archive.mirrorMany('eventSettings', event ? [event] : []);
      archive.mirrorMany('stations', stations);
      archive.mirrorMany('sessions', sessions);
      archive.mirrorMany('progress', progress);
      archive.mirrorMany('codes', codes);
      archive.mirrorMany('analyticsEvents', events);
      return {
        event: event ? toPlainRow('eventSettings', event) : null,
        stations: stations.map((row) => toPlainRow('stations', row)),
        sessions: sessions.map((row) => toPlainRow('sessions', row)),
        progress: progress.map((row) => toPlainRow('progress', row)),
        codes: codes.map((row) => toPlainRow('codes', row)),
        events: events.map((row) => toPlainRow('analyticsEvents', row)),
      };
    },
    () => {
      const archive = getArchiveStore();
      return {
        event: archive.get('eventSettings', EVENT_ID),
        stations: archive.active('stations'),
        sessions: archive.active('sessions').sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
        progress: archive.active('progress'),
        codes: archive.active('codes').sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
        events: archive.active('analyticsEvents').sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
      };
    },
  );

  const stations = [...data.stations].sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
  const stationsById = new Map(stations.map((s) => [s.id, s]));
  const sessions = data.sessions.filter((s) => !s.deletedAt);
  const sessionIds = new Set(sessions.map((s) => s.id));
  // Прогресс учитываем только для активных сессий и существующих станций.
  const progress = data.progress.filter((p) => !p.deletedAt && sessionIds.has(p.sessionId) && stationsById.has(p.stationId));
  const events = data.events.filter((e) => !e.deletedAt);

  return {
    generatedAt: new Date().toISOString(),
    event: data.event,
    stations,
    sessions,
    progress,
    codes: data.codes.filter((c) => !c.deletedAt),
    events,
  };
}

function buildStationStats(snapshot: AnalyticsSnapshot): {
  stations: StationStat[];
  registered: number;
  completedAll: number;
  conversionPercent: number;
  totalCompletions: number;
} {
  const registered = snapshot.sessions.length;
  const totalStations = snapshot.stations.length;
  const byStation = new Map<string, PlainRow[]>();
  for (const station of snapshot.stations) byStation.set(station.id, []);
  for (const p of snapshot.progress) byStation.get(p.stationId)?.push(p);

  const stations: StationStat[] = snapshot.stations.map((s) => {
    const rows = byStation.get(s.id) ?? [];
    const codeRows = rows.filter((row) => row.codeUsed);
    return {
      id: s.id,
      slug: s.slug,
      name: s.name,
      type: s.type,
      completed: rows.length,
      enteredCodes: codeRows.length,
      uniqueCodesUsed: new Set(codeRows.map((row) => row.codeUsed)).size,
      percent: registered > 0 ? Math.round((rows.length / registered) * 1000) / 10 : 0,
    };
  });

  let completedAll = 0;
  for (const session of snapshot.sessions) {
    if (totalStations === 0) break;
    let all = true;
    for (const station of snapshot.stations) {
      const rows = byStation.get(station.id) ?? [];
      if (!rows.some((row) => row.sessionId === session.id)) {
        all = false;
        break;
      }
    }
    if (all) completedAll += 1;
  }
  return {
    stations,
    registered,
    completedAll,
    conversionPercent: registered > 0 ? Math.round((completedAll / registered) * 1000) / 10 : 0,
    totalCompletions: snapshot.progress.length,
  };
}

export function getDashboardStatsFromSnapshot(snapshot: AnalyticsSnapshot): DashboardStats {
  const base = buildStationStats(snapshot);
  const now = Date.now();
  return {
    generatedAt: snapshot.generatedAt,
    eventTitle: snapshot.event?.title || 'Мероприятие',
    registered: base.registered,
    completedAll: base.completedAll,
    conversionPercent: base.conversionPercent,
    totalCompletions: base.totalCompletions,
    activeCodes: snapshot.codes.filter((c) => new Date(c.expiresAt).getTime() > now).length,
    appOpens: snapshot.events.filter((e) => e.eventType === 'app_open').length,
    failedCodeAttempts: snapshot.events.filter((e) => e.eventType === 'code_failed').length,
    stations: base.stations,
  };
}

export async function getDashboardStats(): Promise<DashboardStats> {
  return getDashboardStatsFromSnapshot(await getAnalyticsSnapshot());
}

const BRAND = {
  navy: '2A344F',
  blue: '324A6C',
  crimson: 'A31D3E',
  gold: 'BDA674',
  light: 'F4F1EA',
  white: 'FFFFFF',
  border: 'DAD6CC',
  text: '22283A',
};

function fill(hex: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${hex}` } };
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.height = 32;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: `FF${BRAND.white}` }, size: 10, name: 'Calibri' };
    cell.fill = fill(BRAND.navy);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
      left: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
      bottom: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
      right: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
    };
  });
}

function methodLabel(method: string): string {
  if (method === 'qr') return 'QR-код';
  if (method === 'link') return 'Переход по ссылке';
  return 'Цифровой код';
}

const EVENT_LABELS: Record<string, string> = {
  app_open: 'Открытие приложения',
  session_created: 'Создан код сессии',
  session_resumed: 'Вход по коду сессии',
  station_completed: 'Этап пройден',
  station_repeat: 'Повторное сканирование этапа',
  code_failed: 'Неудачный ввод кода',
  link_clicked: 'Переход по ссылке этапа',
};

// ── Диаграммы и дополнительные листы Excel ──────────────────────────────────

const CHART_SANS = '"CQ Sans Bold", "Segoe UI", Arial, sans-serif';
const CHART_DISPLAY = '"CQ Display", "CQ Sans Bold", "Segoe UI", Arial, sans-serif';
const STAGE_COLORS = ['#2A344F', '#324A6C', '#A31D3E', '#862434', '#A98A54'];
let chartFontsState: boolean | null = null;

function ensureChartFonts(): void {
  if (chartFontsState !== null) return;
  try {
    const fontsDir = path.join(repoRoot, 'web', 'public', 'fonts');
    const sans = path.join(fontsDir, 'NotoSans-Bold.ttf');
    const display = path.join(fontsDir, 'Oswald-SemiBold.ttf');
    if (fs.existsSync(sans)) GlobalFonts.registerFromPath(sans, 'CQ Sans Bold');
    if (fs.existsSync(display)) GlobalFonts.registerFromPath(display, 'CQ Display');
    chartFontsState = true;
  } catch {
    // Если шрифты недоступны, canvas использует системный шрифт из fallback-списка.
    chartFontsState = false;
  }
}

function chartRoundRect(ctx: any, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function chartCard(ctx: any, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFDF8';
  chartRoundRect(ctx, 0.5, 0.5, width - 1, height - 1, 24);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(42, 52, 79, 0.10)';
  chartRoundRect(ctx, 0.5, 0.5, width - 1, height - 1, 24);
  ctx.stroke();
}

function formatChartNumber(value: number): string {
  return new Intl.NumberFormat('ru-RU').format(value);
}

function formatChartPercent(value: number): string {
  return `${String(value).replace('.', ',')}%`;
}

/** Горизонтальная столбчатая диаграмма прохождения этапов (PNG для встраивания в Excel). */
function renderStationsBarChart(stats: DashboardStats): Buffer {
  ensureChartFonts();
  const W = 900;
  const H = 340;
  const scale = 2;
  const canvas = createCanvas(W * scale, H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  chartCard(ctx, W, H);

  const barX = 250;
  const barMaxWidth = W - barX - 142;
  const top = 30;
  const rowHeight = 58;
  const maxValue = Math.max(stats.registered, 1);
  ctx.textBaseline = 'middle';

  stats.stations.forEach((station, index) => {
    const centerY = top + index * rowHeight + rowHeight / 2;
    ctx.font = `600 18px ${CHART_SANS}`;
    ctx.fillStyle = '#2A344F';
    ctx.textAlign = 'left';
    ctx.fillText(station.name, 32, centerY, 202);

    ctx.fillStyle = '#EEE9DE';
    chartRoundRect(ctx, barX, centerY - 11, barMaxWidth, 22, 11);
    ctx.fill();

    if (station.completed > 0) {
      const width = Math.max(8, (station.completed / maxValue) * barMaxWidth);
      ctx.fillStyle = STAGE_COLORS[index % STAGE_COLORS.length];
      chartRoundRect(ctx, barX, centerY - 11, width, 22, 11);
      ctx.fill();
    }

    ctx.font = `600 18px ${CHART_SANS}`;
    ctx.fillStyle = '#2A344F';
    ctx.textAlign = 'right';
    ctx.fillText(`${station.completed} · ${formatChartPercent(station.percent)}`, W - 30, centerY, 132);
  });

  return canvas.toBuffer('image/png');
}

/** Кольцевая диаграмма завершённости маршрута (PNG для встраивания в Excel). */
function renderDonutChart(stats: DashboardStats): Buffer {
  ensureChartFonts();
  const W = 520;
  const H = 340;
  const scale = 2;
  const canvas = createCanvas(W * scale, H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  chartCard(ctx, W, H);

  const cx = 165;
  const cy = 170;
  const radius = 92;
  const lineWidth = 32;
  const fraction = stats.registered > 0 ? Math.min(1, stats.completedAll / stats.registered) : 0;

  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = '#EEE8DC';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  if (fraction > 0) {
    const gradient = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    gradient.addColorStop(0, '#D6BF94');
    gradient.addColorStop(1, '#A98A54');
    ctx.strokeStyle = gradient;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.min(fraction, 0.9999) * Math.PI * 2);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#2A344F';
  ctx.font = `600 46px ${CHART_DISPLAY}`;
  ctx.fillText(formatChartPercent(stats.conversionPercent), cx, cy - 5, 148);
  ctx.font = `600 11px ${CHART_SANS}`;
  ctx.fillStyle = '#737B8C';
  ctx.fillText('ВСЕ 5 ЭТАПОВ', cx, cy + 36, 148);

  const legendX = 302;
  const legend = (y: number, label: string, value: number, color: string, dot: string) => {
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(legendX + 5, y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.font = `600 11px ${CHART_SANS}`;
    ctx.fillStyle = '#7B8292';
    ctx.fillText(label, legendX + 17, y, 188);
    ctx.font = `600 30px ${CHART_DISPLAY}`;
    ctx.fillStyle = color;
    ctx.fillText(formatChartNumber(value), legendX, y + 31, 188);
  };
  legend(82, 'УЧАСТНИКОВ', stats.registered, '#2A344F', '#324A6C');
  legend(162, 'ПРОШЛИ ВСЕ 5 ЭТАПОВ', stats.completedAll, '#8A6B32', '#BDA674');
  legend(242, 'ЕЩЁ В ПУТИ', Math.max(0, stats.registered - stats.completedAll), '#A31D3E', '#A31D3E');

  return canvas.toBuffer('image/png');
}

function paintRange(ws: ExcelJS.Worksheet, range: string, hex: string): void {
  const [startAddress, endAddress] = range.split(':');
  const start = ws.getCell(startAddress);
  const end = ws.getCell(endAddress || startAddress);
  for (let row = start.row; row <= end.row; row += 1) {
    for (let col = start.col; col <= end.col; col += 1) {
      ws.getCell(row, col).fill = fill(hex);
    }
  }
}

function setMergedBlock(
  ws: ExcelJS.Worksheet,
  range: string,
  value: ExcelJS.CellValue,
  options: {
    fillColor: string;
    fontColor: string;
    size?: number;
    display?: boolean;
    borderColor?: string;
    horizontal?: ExcelJS.Alignment['horizontal'];
  },
): void {
  ws.mergeCells(range);
  const masterAddress = range.split(':')[0];
  const normalizeHex = (value: string) => value.replace('#', '').toUpperCase();
  paintRange(ws, range, normalizeHex(options.fillColor));
  const cell = ws.getCell(masterAddress);
  cell.value = value;
  cell.font = {
    name: options.display ? 'Oswald' : 'Calibri',
    size: options.size ?? 12,
    bold: true,
    color: { argb: `FF${normalizeHex(options.fontColor)}` },
  };
  cell.alignment = {
    wrapText: true,
    vertical: 'middle',
    horizontal: options.horizontal ?? 'center',
    indent: options.horizontal === 'left' ? 1 : 0,
  };
  if (options.borderColor) {
    const border = { style: 'thin' as const, color: { argb: `FF${normalizeHex(options.borderColor)}` } };
    cell.border = { top: border, left: border, bottom: border, right: border };
  }
}

/** Лист «Дашборд»: KPI-плитки, две встроенные диаграммы и таблица с data bar. */
async function addDashboardSheet(
  workbook: ExcelJS.Workbook,
  snapshot: AnalyticsSnapshot,
  stats: DashboardStats,
): Promise<void> {
  const ws = workbook.addWorksheet('Дашборд', {
    views: [{ showGridLines: false }],
    properties: { defaultColWidth: 14 },
  });
  for (let col = 1; col <= 10; col += 1) ws.getColumn(col).width = 14.5;

  ws.mergeCells('A1:J2');
  paintRange(ws, 'A1:J2', BRAND.navy);
  const title = ws.getCell('A1');
  title.value = 'Дашборд мероприятия';
  title.font = { name: 'Calibri', size: 20, bold: true, color: { argb: `FF${BRAND.white}` } };
  title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 27;
  ws.getRow(2).height = 19;

  ws.mergeCells('A3:J3');
  const subtitle = ws.getCell('A3');
  subtitle.value = `${snapshot.event?.title || 'Мероприятие'} · сформировано ${new Date(snapshot.generatedAt).toLocaleString('ru-RU')}`;
  subtitle.font = { italic: true, size: 10, color: { argb: 'FF5A6075' } };
  subtitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(3).height = 22;

  const tiles: { range: string; value: string; label: string; color: string; bg: string }[] = [
    { range: 'A5:B7', value: formatNumberValue(stats.registered), label: 'ЗАРЕГИСТРИРОВАНО УЧАСТНИКОВ', color: BRAND.navy, bg: 'F3EEE4' },
    { range: 'C5:D7', value: formatNumberValue(stats.completedAll), label: 'ПРОШЛИ ВСЕ 5 ЭТАПОВ', color: BRAND.crimson, bg: 'F8EBEF' },
    { range: 'E5:F7', value: formatNumberValue(stats.totalCompletions), label: 'ПРОХОЖДЕНИЙ ЭТАПОВ', color: BRAND.blue, bg: 'E9EEF6' },
    { range: 'G5:H7', value: formatNumberValue(stats.activeCodes), label: 'АКТИВНЫХ КОДОВ', color: BRAND.navy, bg: 'EFEFE6' },
    { range: 'I5:J7', value: formatNumberValue(stats.appOpens), label: 'ЗАХОДОВ В ПРИЛОЖЕНИЕ', color: '#8A6B32', bg: 'F5EFE0' },
  ];
  for (const tile of tiles) {
    ws.mergeCells(tile.range);
    paintRange(ws, tile.range, tile.bg);
    const cell = ws.getCell(tile.range.split(':')[0]);
    cell.value = {
      richText: [
        {
          text: `${tile.value}\n`,
          font: { name: 'Calibri', size: 24, bold: true, color: { argb: `FF${tile.color.replace('#', '').toUpperCase()}` } },
        },
        { text: tile.label, font: { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF6B7384' } } },
      ],
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
  }
  for (const row of [5, 6, 7]) ws.getRow(row).height = 22;

  ws.mergeCells('A9:F9');
  ws.getCell('A9').value = 'Участники по этапам';
  ws.getCell('A9').font = { bold: true, size: 12, color: { argb: `FF${BRAND.navy}` } };
  ws.getCell('A9').alignment = { vertical: 'middle', horizontal: 'left' };
  paintRange(ws, 'A9:F9', 'F7F3EA');
  ws.mergeCells('G9:J9');
  ws.getCell('G9').value = 'Полный маршрут';
  ws.getCell('G9').font = { bold: true, size: 12, color: { argb: `FF${BRAND.navy}` } };
  ws.getCell('G9').alignment = { vertical: 'middle', horizontal: 'left' };
  paintRange(ws, 'G9:J9', 'F7F3EA');
  ws.getRow(9).height = 24;
  for (let row = 10; row <= 25; row += 1) ws.getRow(row).height = 19;

  const barImageId = workbook.addImage({ buffer: renderStationsBarChart(stats) as any, extension: 'png' });
  const donutImageId = workbook.addImage({ buffer: renderDonutChart(stats) as any, extension: 'png' });
  ws.addImage(barImageId, {
    tl: { col: 0.08, row: 9.06 },
    ext: { width: 650, height: 246 },
    editAs: 'oneCell',
  });
  ws.addImage(donutImageId, {
    tl: { col: 6.28, row: 9.06 },
    ext: { width: 390, height: 255 },
    editAs: 'oneCell',
  });

  ws.mergeCells('A27:J27');
  ws.getCell('A27').value = 'Показатели по этапам';
  ws.getCell('A27').font = { bold: true, size: 12, color: { argb: `FF${BRAND.navy}` } };
  ws.getCell('A27').alignment = { vertical: 'middle', horizontal: 'left' };
  paintRange(ws, 'A27:J27', 'F7F3EA');
  ws.getRow(27).height = 24;

  ws.mergeCells('A28:B28');
  ws.getCell('A28').value = 'Этап';
  ws.getCell('C28').value = 'Участники';
  ws.getCell('D28').value = 'Доля';
  ws.getCell('E28').value = 'Вводы кодов';
  ws.getCell('F28').value = 'Переходы';
  styleHeaderRow(ws.getRow(28));
  for (const addr of ['A28', 'C28', 'D28', 'E28', 'F28']) {
    ws.getCell(addr).fill = fill(BRAND.navy);
    ws.getCell(addr).font = { bold: true, size: 10, color: { argb: `FF${BRAND.white}` } };
    ws.getCell(addr).alignment = { vertical: 'middle', horizontal: addr === 'A28' ? 'left' : 'center', wrapText: true };
    ws.getCell(addr).border = {
      top: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
      left: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
      bottom: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
      right: { style: 'thin', color: { argb: `FF${BRAND.navy}` } },
    };
  }
  ws.getRow(28).height = 27;

  let rowNumber = 29;
  for (const station of stats.stations) {
    ws.mergeCells(`A${rowNumber}:B${rowNumber}`);
    ws.getCell(`A${rowNumber}`).value = station.name;
    ws.getCell(`C${rowNumber}`).value = station.completed;
    ws.getCell(`D${rowNumber}`).value = `${String(station.percent).replace('.', ',')}%`;
    ws.getCell(`E${rowNumber}`).value = station.type === 'CODE' ? station.enteredCodes : '—';
    ws.getCell(`F${rowNumber}`).value = station.type === 'LINK' ? station.completed : '—';
    for (const col of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const cell = ws.getCell(`${col}${rowNumber}`);
      cell.border = { bottom: { style: 'thin', color: { argb: `FF${BRAND.border}` } } };
      cell.font = { size: 10, color: { argb: `FF${BRAND.text}` }, bold: col === 'A' };
      cell.alignment = { vertical: 'middle', horizontal: col === 'A' || col === 'B' ? 'left' : 'center' };
    }
    ws.getRow(rowNumber).height = 21;
    rowNumber += 1;
  }
  ws.mergeCells(`A${rowNumber}:B${rowNumber}`);
  ws.getCell(`A${rowNumber}`).value = 'Все 5 этапов вместе';
  ws.getCell(`C${rowNumber}`).value = stats.completedAll;
  ws.getCell(`D${rowNumber}`).value = `${String(stats.conversionPercent).replace('.', ',')}%`;
  ws.getCell(`E${rowNumber}`).value = '—';
  ws.getCell(`F${rowNumber}`).value = '—';
  for (const col of ['A', 'B', 'C', 'D', 'E', 'F']) {
    const cell = ws.getCell(`${col}${rowNumber}`);
    cell.fill = fill('F7EFF1');
    cell.font = { size: 10, bold: true, color: { argb: `FF${BRAND.navy}` } };
    cell.alignment = { vertical: 'middle', horizontal: col === 'A' || col === 'B' ? 'left' : 'center' };
    cell.border = { bottom: { style: 'thin', color: { argb: `FF${BRAND.border}` } } };
  }
  ws.getRow(rowNumber).height = 22;

  try {
    ws.addConditionalFormatting({
      ref: `C29:C${rowNumber - 1}`,
      rules: [
        {
          type: 'dataBar',
          priority: 1,
          cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: Math.max(stats.registered, 1) }],
          color: { argb: 'FFA31D3E' },
        },
      ] as any,
    });
  } catch {
    // Условное форматирование — дополнительная визуализация; диаграммы и таблицы уже содержат данные.
  }

  const footnoteRow = rowNumber + 2;
  ws.mergeCells(`A${footnoteRow}:J${footnoteRow}`);
  ws.getCell(`A${footnoteRow}`).value =
    'Диаграммы построены по данным мероприятия. Доля этапа считается от числа зарегистрированных участников.';
  ws.getCell(`A${footnoteRow}`).font = { italic: true, size: 9, color: { argb: 'FF7B8292' } };
  ws.getCell(`A${footnoteRow}`).alignment = { wrapText: true, vertical: 'top' };
  ws.getRow(footnoteRow).height = 22;
}

/** Лист «Схема маршрута»: наглядная карта пути участника и таблица вводов кодов. */
function addRouteMapSheet(workbook: ExcelJS.Workbook, stats: DashboardStats): void {
  const ws = workbook.addWorksheet('Схема маршрута', {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      horizontalCentered: true,
    },
  });
  const widths = [11, 22, 4, 22, 4, 22, 4, 22, 4, 22, 4, 24];
  widths.forEach((width, index) => {
    ws.getColumn(index + 1).width = width;
  });

  setMergedBlock(ws, 'A1:L2', 'Схема маршрута участника', {
    fillColor: BRAND.navy,
    fontColor: BRAND.white,
    size: 18,
    horizontal: 'left',
  });
  ws.getRow(1).height = 27;
  ws.getRow(2).height = 19;
  ws.mergeCells('A3:L3');
  ws.getCell('A3').value = `${stats.eventTitle} · путь от старта до мерча`;
  ws.getCell('A3').font = { italic: true, size: 10, color: { argb: 'FF5A6075' } };
  ws.getCell('A3').alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(3).height = 22;

  setMergedBlock(ws, 'A5:A9', 'СТАРТ\n\nНовый\nучастник', {
    fillColor: 'F3EEE4',
    fontColor: BRAND.navy,
    size: 11,
    borderColor: 'DAD6CC',
  });

  const cardColumns = ['B', 'D', 'F', 'H', 'J'];
  stats.stations.slice(0, 5).forEach((station, index) => {
    const col = cardColumns[index];
    const value = `0${index + 1}\n\n${station.name}\n\n${formatChartNumber(station.completed)} участн.\n${formatChartPercent(station.percent)}`;
    setMergedBlock(ws, `${col}5:${col}9`, value, {
      fillColor: STAGE_COLORS[index % STAGE_COLORS.length].replace('#', ''),
      fontColor: BRAND.white,
      size: 12,
      borderColor: 'FFFDF8',
    });
  });
  ['C', 'E', 'G', 'I', 'K'].forEach((col) => {
    setMergedBlock(ws, `${col}5:${col}9`, '→', {
      fillColor: 'FFFDF8',
      fontColor: '#B18F55',
      size: 22,
    });
  });
  setMergedBlock(ws, 'L5:L9', `МЕРЧ\n\nВсе 5 этапов\n\n${formatChartNumber(stats.completedAll)} участн.\n${formatChartPercent(stats.conversionPercent)}`, {
    fillColor: BRAND.gold,
    fontColor: '2A1D22',
    size: 12,
    borderColor: 'FFFDF8',
  });
  for (let row = 5; row <= 9; row += 1) ws.getRow(row).height = 30;

  ws.mergeCells('A11:L11');
  ws.getCell('A11').value =
    'На схеме — сколько участников прошло каждый этап и какая это доля от всех зарегистрированных. Стрелки показывают путь к мерчу.';
  ws.getCell('A11').font = { italic: true, size: 9.5, color: { argb: 'FF6B7384' } };
  ws.getCell('A11').alignment = { wrapText: true, vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(11).height = 28;

  ws.mergeCells('A13:F13');
  ws.getCell('A13').value = 'Вводы кодов по станциям';
  ws.getCell('A13').font = { bold: true, size: 12, color: { argb: `FF${BRAND.navy}` } };
  ws.getCell('A13').alignment = { vertical: 'middle', horizontal: 'left' };
  paintRange(ws, 'A13:F13', 'F7F3EA');
  ws.getRow(13).height = 24;

  ws.mergeCells('A14:B14');
  ws.getCell('A14').value = 'Станция';
  ws.getCell('C14').value = 'Участники';
  ws.getCell('D14').value = 'Вводов кодов';
  ws.getCell('E14').value = 'Уникальных кодов';
  ws.getCell('F14').value = 'Доля';
  styleHeaderRow(ws.getRow(14));
  let r = 15;
  for (const station of stats.stations) {
    ws.mergeCells(`A${r}:B${r}`);
    ws.getCell(`A${r}`).value = station.name;
    ws.getCell(`C${r}`).value = station.completed;
    ws.getCell(`D${r}`).value = station.type === 'CODE' ? station.enteredCodes : '—';
    ws.getCell(`E${r}`).value = station.type === 'CODE' ? station.uniqueCodesUsed : '—';
    ws.getCell(`F${r}`).value = formatChartPercent(station.percent);
    for (const col of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const cell = ws.getCell(`${col}${r}`);
      cell.border = { bottom: { style: 'thin', color: { argb: `FF${BRAND.border}` } } };
      cell.font = { size: 10, color: { argb: `FF${BRAND.text}` }, bold: col === 'A' };
      cell.alignment = { vertical: 'middle', horizontal: col === 'A' || col === 'B' ? 'left' : 'center' };
    }
    ws.getRow(r).height = 21;
    r += 1;
  }
}

function formatNumberValue(value: number): string {
  return new Intl.NumberFormat('ru-RU').format(value);
}

/** Формирует .xlsx с несколькими листами. Не содержит спецкодов сотрудников. */
export async function buildExcelWorkbook(snapshot: AnalyticsSnapshot): Promise<Buffer> {
  const stats = getDashboardStatsFromSnapshot(snapshot);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Колледж Президентской академии';
  workbook.title = 'Итоги мероприятия';
  workbook.subject = 'Геймификация дня открытых дверей';
  workbook.created = new Date();

  const stationBySession = new Map<string, Map<string, PlainRow>>();
  for (const p of snapshot.progress) {
    if (!stationBySession.has(p.sessionId)) stationBySession.set(p.sessionId, new Map());
    stationBySession.get(p.sessionId)!.set(p.stationId, p);
  }
  const sessionCodeById = new Map(snapshot.sessions.map((s) => [s.id, s.shortCode]));
  const stationNameById = new Map(snapshot.stations.map((s) => [s.id, s.name]));

  // ── Лист «Дашборд»: KPI, диаграммы и таблица с data bar ──────────────────
  await addDashboardSheet(workbook, snapshot, stats);

  // ── Лист 1. Сводка ────────────────────────────────────────────────────────
  const summary = workbook.addWorksheet('Сводка', {
    views: [{ showGridLines: false }],
    properties: { defaultColWidth: 22 },
  });
  summary.mergeCells('A1:E1');
  const titleCell = summary.getCell('A1');
  titleCell.value = 'Колледж Президентской академии — итоги мероприятия';
  titleCell.font = { bold: true, size: 16, color: { argb: `FF${BRAND.white}` } };
  titleCell.fill = fill(BRAND.navy);
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summary.getRow(1).height = 38;

  summary.mergeCells('A2:E2');
  summary.getCell('A2').value = `${snapshot.event?.title || 'Мероприятие'} · сформировано ${new Date(snapshot.generatedAt).toLocaleString('ru-RU')}`;
  summary.getCell('A2').font = { italic: true, color: { argb: 'FF5A6075' }, size: 10 };
  summary.getCell('A2').alignment = { vertical: 'middle', indent: 1 };
  summary.getRow(2).height = 22;

  const kpiRows: [string, string | number, string?][] = [
    ['Зарегистрировано участников (уникальных кодов сессий)', stats.registered],
    ['Прошли все 5 этапов', stats.completedAll],
    ['Доля участников, прошедших все 5 этапов', `${stats.conversionPercent}%`],
    ['Всего прохождений этапов', stats.totalCompletions],
    ['Активных кодов станций на момент выгрузки', stats.activeCodes],
    ['Заходов в приложение (app_open)', stats.appOpens],
    ['Неудачных попыток ввода кодов', stats.failedCodeAttempts],
  ];
  let r = 4;
  for (const [label, value] of kpiRows) {
    summary.mergeCells(`A${r}:C${r}`);
    const lc = summary.getCell(`A${r}`);
    lc.value = label;
    lc.font = { bold: true, size: 11, color: { argb: `FF${BRAND.text}` } };
    lc.fill = fill(BRAND.light);
    lc.alignment = { vertical: 'middle', indent: 1 };
    lc.border = { bottom: { style: 'thin', color: { argb: `FF${BRAND.border}` } } };
    const vc = summary.getCell(`D${r}`);
    vc.value = value;
    vc.font = { bold: true, size: 13, color: { argb: `FF${BRAND.crimson}` } };
    vc.alignment = { vertical: 'middle', horizontal: 'center' };
    vc.fill = fill(BRAND.light);
    summary.getCell(`E${r}`).fill = fill(BRAND.light);
    summary.getRow(r).height = 24;
    r += 1;
  }

  r += 1;
  summary.mergeCells(`A${r}:E${r}`);
  summary.getCell(`A${r}`).value = 'Прохождение этапов';
  summary.getCell(`A${r}`).font = { bold: true, size: 13, color: { argb: `FF${BRAND.navy}` } };
  summary.getRow(r).height = 24;
  r += 1;
  const stationHeaderRow = r;
  summary.getRow(r).values = ['Этап', 'Тип', 'Участников прошли', 'Вводов кодов', 'Доля от зарегистрированных'];
  styleHeaderRow(summary.getRow(r));
  r += 1;
  for (const station of stats.stations) {
    summary.getRow(r).values = [
      station.name,
      station.type === 'CODE' ? 'Цифровой код / QR' : 'Переход по ссылке',
      station.completed,
      station.enteredCodes,
      `${station.percent}%`,
    ];
    summary.getRow(r).height = 21;
    r += 1;
  }
  summary.getRow(r).values = ['Все 5 этапов вместе', '—', stats.completedAll, '—', `${stats.conversionPercent}%`];
  summary.getRow(r).font = { bold: true };
  summary.getRow(r).eachCell((cell) => {
    cell.fill = fill('F7EFF1');
    cell.border = { top: { style: 'thin', color: { argb: `FF${BRAND.border}` } } };
  });
  for (let row = stationHeaderRow + 1; row <= r; row += 1) {
    const rowObj = summary.getRow(row);
    for (let col = 1; col <= 5; col += 1) {
      const cell = rowObj.getCell(col);
      cell.border = {
        bottom: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
        left: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
        right: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
      };
      if (col >= 3) cell.alignment = { horizontal: 'center', vertical: 'middle' };
      else cell.alignment = { vertical: 'middle', wrapText: true };
    }
  }
  summary.columns = [{ width: 48 }, { width: 26 }, { width: 20 }, { width: 16 }, { width: 28 }];

  // ── Лист 2. Участники ────────────────────────────────────────────────────
  const participants = workbook.addWorksheet('Участники', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }],
  });
  const pHeaders = [
    '№',
    'Код сессии',
    'Создан',
    'Действует до',
    'Пройдено этапов',
    'Все 5 этапов',
  ];
  for (const station of snapshot.stations) {
    pHeaders.push(`${station.name} — статус`, `${station.name} — когда`, `${station.name} — код / способ`);
  }
  participants.getRow(1).values = pHeaders;
  styleHeaderRow(participants.getRow(1));
  participants.getColumn(1).width = 6;
  participants.getColumn(2).width = 15;
  participants.getColumn(3).width = 19;
  participants.getColumn(4).width = 19;
  participants.getColumn(5).width = 10;
  participants.getColumn(6).width = 12;
  for (let i = 7; i <= pHeaders.length; i += 1) participants.getColumn(i).width = i % 3 === 1 ? 20 : 24;

  snapshot.sessions.forEach((session, index) => {
    const rowNumber = index + 2;
    const row = participants.getRow(rowNumber);
    const map = stationBySession.get(session.id) ?? new Map<string, PlainRow>();
    const completed = snapshot.stations.filter((s) => map.has(s.id)).length;
    const all = snapshot.stations.length > 0 && completed === snapshot.stations.length;
    row.getCell(1).value = index + 1;
    row.getCell(2).value = session.shortCode;
    row.getCell(3).value = new Date(session.createdAt);
    row.getCell(4).value = new Date(session.expiresAt);
    row.getCell(5).value = completed;
    row.getCell(6).value = all ? 'Да' : 'Нет';
    row.getCell(3).numFmt = 'dd.mm.yyyy hh:mm';
    row.getCell(4).numFmt = 'dd.mm.yyyy hh:mm';
    let col = 7;
    for (const station of snapshot.stations) {
      const p = map.get(station.id);
      row.getCell(col).value = p ? 'Пройден' : '—';
      row.getCell(col + 1).value = p ? new Date(p.completedAt) : '';
      if (p) row.getCell(col + 1).numFmt = 'dd.mm.yyyy hh:mm';
      row.getCell(col + 2).value = p
        ? station.type === 'LINK'
          ? 'Переход по ссылке'
          : `${p.codeUsed ?? ''} · ${methodLabel(p.method || 'code')}`.trim()
        : '—';
      col += 3;
    }
    row.eachCell((cell) => {
      cell.alignment = { vertical: 'middle', wrapText: true, horizontal: 'left' };
      cell.border = { bottom: { style: 'hair', color: { argb: `FF${BRAND.border}` } } };
    });
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(2).font = { bold: true, name: 'Consolas', size: 11 };
    row.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(6).font = { bold: true, color: { argb: all ? 'FF1E6B45' : `FF${BRAND.text}` } };
    if (all) row.getCell(6).fill = fill('E8F3EC');
    row.height = 21;
  });
  participants.autoFilter = { from: 'A1', to: participants.getCell(1, pHeaders.length).address };

  // ── Лист 3. Детально по этапам ────────────────────────────────────────────
  const detail = workbook.addWorksheet('Детально по этапам', { views: [{ state: 'frozen', ySplit: 1 }] });
  detail.getRow(1).values = [
    'Этап',
    'Тип',
    'Уникальных участников',
    '% от зарегистрированных',
    'Вводов цифровых/QR-кодов',
    'Уникальных кодов станции использовано',
    'Переходов по ссылке',
  ];
  styleHeaderRow(detail.getRow(1));
  detail.columns = [{ width: 42 }, { width: 24 }, { width: 16 }, { width: 18 }, { width: 20 }, { width: 24 }, { width: 18 }];
  let dr = 2;
  for (const station of stats.stations) {
    const codeRows = snapshot.progress.filter((p) => p.stationId === station.id && p.codeUsed);
    detail.getRow(dr).values = [
      station.name,
      station.type === 'CODE' ? 'Цифровой код / QR' : 'Переход по ссылке',
      station.completed,
      `${station.percent}%`,
      station.type === 'CODE' ? station.enteredCodes : '—',
      station.type === 'CODE' ? station.uniqueCodesUsed : '—',
      station.type === 'LINK' ? station.completed : '—',
    ];
    dr += 1;
  }
  detail.getRow(dr).values = [
    'Все 5 этапов вместе',
    '—',
    stats.completedAll,
    `${stats.conversionPercent}%`,
    '—',
    '—',
    '—',
  ];
  detail.getRow(dr).font = { bold: true };
  detail.getRow(dr).eachCell((cell) => {
    cell.fill = fill('F7EFF1');
  });
  for (let row = 2; row <= dr; row += 1) {
    detail.getRow(row).eachCell((cell, col) => {
      cell.border = {
        top: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
        bottom: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
        left: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
        right: { style: 'thin', color: { argb: `FF${BRAND.border}` } },
      };
      if (col >= 3) cell.alignment = { horizontal: 'center', vertical: 'middle' };
      else cell.alignment = { vertical: 'middle', wrapText: true };
    });
    detail.getRow(row).height = 23;
  }
  dr += 2;
  detail.mergeCells(`A${dr}:G${dr}`);
  detail.getCell(`A${dr}`).value =
    '«Все 5 этапов вместе» — участники, у которых отмечены все пять этапов. «Вводов кодов» — число участников, засчитавших код на станции; один код станции может использовать несколько участников в течение 30 минут.';
  detail.getCell(`A${dr}`).font = { italic: true, size: 9, color: { argb: 'FF5A6075' } };
  detail.getCell(`A${dr}`).alignment = { wrapText: true, vertical: 'top' };
  detail.getRow(dr).height = 34;

  // ── Лист «Схема маршрута»: наглядная карта пути участника ─────────────────
  addRouteMapSheet(workbook, stats);

  // ── Лист 4. События аналитики ─────────────────────────────────────────────
  const events = workbook.addWorksheet('События', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  events.getRow(1).values = ['Время', 'Код сессии', 'Событие', 'Этап', 'Детали (JSON)'];
  styleHeaderRow(events.getRow(1));
  events.columns = [{ width: 21 }, { width: 15 }, { width: 32 }, { width: 30 }, { width: 70 }];
  snapshot.events.forEach((event, index) => {
    const row = events.getRow(index + 2);
    row.values = [
      new Date(event.createdAt),
      event.sessionId ? sessionCodeById.get(event.sessionId) ?? '—' : '—',
      EVENT_LABELS[event.eventType] ?? event.eventType,
      event.stationId ? stationNameById.get(event.stationId) ?? '—' : '—',
      JSON.stringify(event.metadata ?? {}),
    ];
    row.getCell(1).numFmt = 'dd.mm.yyyy hh:mm:ss';
    row.height = 20;
    row.eachCell((cell) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'hair', color: { argb: `FF${BRAND.border}` } } };
    });
  });
  events.autoFilter = { from: 'A1', to: 'E1' };

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}
