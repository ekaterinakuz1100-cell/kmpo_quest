import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';

fs.mkdirSync(config.logDir, { recursive: true });
const logFile = path.join(config.logDir, 'app.log');
const MAX_LOG_SIZE = 5 * 1024 * 1024;

function rotateIfNeeded(): void {
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_SIZE) {
      fs.renameSync(logFile, `${logFile}.1`);
    }
  } catch {
    // Логирование не должно ронять бизнес-операции.
  }
}

function serializeMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (value instanceof Error) {
      result[key] = { name: value.name, message: value.message };
    } else if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function write(level: 'info' | 'warn' | 'error', message: string, meta: Record<string, unknown> = {}): void {
  const record = { ts: new Date().toISOString(), level, msg: message, ...serializeMeta(meta) };
  const line = JSON.stringify(record);
  rotateIfNeeded();
  try {
    fs.appendFileSync(logFile, `${line}\n`, 'utf8');
  } catch {
    // ignore disk errors
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) => write('info', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => write('warn', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => write('error', message, meta),
};
