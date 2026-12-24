import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { STATION_CODE_TTL_MINUTES } from '../config';
import { fail, withStore } from '../ops';
import { getArchiveStore } from '../runtime-store';
import { generateStationCode } from '../codes';
import { toPlainRow, type PlainRow } from '../collections';

export async function makeQrDataUrl(value: string): Promise<string> {
  return QRCode.toDataURL(value, {
    width: 640,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#1B2438', light: '#FFFFFF' },
  });
}

/** Активные коды станций, созданные конкретным сотрудником. */
export async function listMyStationCodes(userId: string): Promise<PlainRow[]> {
  const now = new Date();
  const { data } = await withStore(
    'codes.listMine',
    async (client) => {
      const rows = await client.code.findMany({
        where: { createdBy: userId, deletedAt: null, expiresAt: { gt: now } },
        include: { station: true },
        orderBy: { createdAt: 'desc' },
      });
      const archive = getArchiveStore();
      archive.mirrorMany('codes', rows);
      archive.mirrorMany('stations', rows.map((row) => row.station).filter(Boolean));
      return rows.map((row) => ({
        ...toPlainRow('codes', row),
        station: row.station ? toPlainRow('stations', row.station) : null,
      }));
    },
    () => {
      const archive = getArchiveStore();
      return archive
        .active('codes')
        .filter((row) => row.createdBy === userId && new Date(row.expiresAt).getTime() > now.getTime())
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .map((row) => ({
          ...row,
          station: archive.get('stations', row.stationId),
        }));
    },
  );
  return data;
}

/** Генерирует шестизначный код станции с TTL ровно 30 минут. QR кодирует только цифровой код. */
export async function createStationCode(
  userId: string,
  stationIdRaw: string,
): Promise<PlainRow & { qrDataUrl: string; station: PlainRow }> {
  const stationId = String(stationIdRaw ?? '').trim();
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + STATION_CODE_TTL_MINUTES * 60 * 1000);

  const { data } = await withStore<PlainRow & { station: PlainRow }>(
    'codes.create',
    async (client) => {
      const station = await client.station.findUnique({ where: { id: stationId } });
      if (!station || station.deletedAt || station.type !== 'CODE') {
        fail(400, 'STATION_NOT_CODE', 'Коды можно генерировать только для станций с цифровым кодом');
      }
      let created: any = null;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const candidate = generateStationCode();
        const collision = await client.code.findUnique({ where: { code: candidate } });
        if (collision) continue;
        created = await client.code.create({
          data: {
            code: candidate,
            stationId: station.id,
            createdBy: userId,
            createdAt: now,
            expiresAt,
            isUsed: false,
            useCount: 0,
          },
        });
        break;
      }
      if (!created) fail(500, 'CODE_GENERATION_FAILED', 'Не удалось сгенерировать уникальный код станции');
      const archive = getArchiveStore();
      archive.mirrorMany('codes', [created]);
      return {
        ...toPlainRow('codes', created),
        station: toPlainRow('stations', station),
      };
    },
    () => {
      const archive = getArchiveStore();
      const station = archive.get('stations', stationId);
      if (!station || station.deletedAt || station.type !== 'CODE') {
        fail(400, 'STATION_NOT_CODE', 'Коды можно генерировать только для станций с цифровым кодом');
      }
      const used = new Set(archive.all('codes').map((row) => row.code));
      let code: string | null = null;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const candidate = generateStationCode();
        if (!used.has(candidate)) {
          code = candidate;
          break;
        }
      }
      if (!code) fail(500, 'CODE_GENERATION_FAILED', 'Не удалось сгенерировать уникальный код станции');
      const created = archive.put(
        'codes',
        {
          id: crypto.randomUUID(),
          code,
          stationId: station.id,
          createdBy: userId,
          createdAt: nowIso,
          expiresAt: expiresAt.toISOString(),
          isUsed: false,
          usedBySession: null,
          useCount: 0,
          updatedAt: nowIso,
          deletedAt: null,
        },
        { dirty: true },
      );
      return { ...created, station } as PlainRow & { station: PlainRow };
    },
  );

  return { ...data, qrDataUrl: await makeQrDataUrl(String(data.code)) };
}
