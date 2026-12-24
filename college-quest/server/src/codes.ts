import crypto from 'node:crypto';
import {
  NEXT_EVENT_CUTOFF_HOURS,
  PARTICIPANT_ALPHABET,
  SESSION_CODE_REGEX,
  SESSION_TTL_DAYS,
  STATION_CODE_REGEX,
} from './config';

export function generateParticipantCode(): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = 'S';
    for (let i = 0; i < 7; i += 1) {
      code += PARTICIPANT_ALPHABET[crypto.randomInt(0, PARTICIPANT_ALPHABET.length)];
    }
    // Буква S уже даёт букву, требуем хотя бы одну цифру среди остальных символов.
    if (/[2-9]/.test(code.slice(1)) && SESSION_CODE_REGEX.test(code)) return code;
  }
  throw new Error('Не удалось сгенерировать код сессии');
}

export function generateStationCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function normalizeSessionCodeInput(input: unknown): string {
  return String(input ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '');
}

export function normalizeStationCodeInput(input: unknown): string | null {
  const value = String(input ?? '').trim();
  if (STATION_CODE_REGEX.test(value)) return value;
  const embedded = value.match(/(?:^|\D)(\d{6})(?:\D|$)/);
  return embedded ? embedded[1] : null;
}

/**
 * Срок жизни кода сессии: ровно 2 недели с создания ИЛИ за 12 часов до следующего
 * мероприятия — что наступит раньше. Без nextEventAt действует только 2 недели.
 */
export function computeSessionExpiresAt(createdAt: Date, nextEventAt: Date | string | null | undefined): Date {
  const twoWeeks = createdAt.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  if (!nextEventAt) return new Date(twoWeeks);
  const next = new Date(nextEventAt);
  if (Number.isNaN(next.getTime())) return new Date(twoWeeks);
  const cutoff = next.getTime() - NEXT_EVENT_CUTOFF_HOURS * 60 * 60 * 1000;
  return new Date(Math.min(twoWeeks, cutoff));
}

export function isSessionUsable(
  session: Record<string, any> | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!session) return false;
  if (session.deletedAt) return false;
  if (!session.isActive) return false;
  return new Date(session.expiresAt).getTime() > now.getTime();
}

export function isValidSessionCodeFormat(code: string): boolean {
  return SESSION_CODE_REGEX.test(code);
}
