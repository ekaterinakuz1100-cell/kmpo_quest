#!/usr/bin/env node
/* Обёртка над Prisma CLI: загружает корневой .env и собирает DATABASE_URL из PG*-переменных. */
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const serverRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverRoot, '..');
const dotenv = require(path.join(repoRoot, 'node_modules', 'dotenv'));

for (const envFile of [path.join(repoRoot, '.env'), path.join(serverRoot, '.env')]) {
  if (fs.existsSync(envFile)) dotenv.config({ path: envFile, override: false });
}

if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
  const host = (process.env.PGHOST || '').trim();
  const database = (process.env.PGDATABASE || '').trim();
  const user = (process.env.PGUSER || 'postgres').trim();
  if (host && database) {
    const port = (process.env.PGPORT || '5432').trim();
    const password = process.env.PGPASSWORD || '';
    const auth = `${encodeURIComponent(user)}${password ? ':' + encodeURIComponent(password) : ''}`;
    process.env.DATABASE_URL = `postgresql://${auth}@${host}:${port}/${encodeURIComponent(database)}?schema=public&connect_timeout=5`;
  } else {
    console.error('Не задано подключение к PostgreSQL: укажите DATABASE_URL или PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE в корневом .env');
    process.exit(1);
  }
}

let prismaCli;
try {
  prismaCli = require.resolve('prisma/build/index.js', { paths: [serverRoot] });
} catch {
  console.error('Prisma CLI не найден. Выполните npm install в корне проекта.');
  process.exit(1);
}

const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd: serverRoot,
  env: process.env,
});
process.exit(result.status === null ? 1 : result.status);
