'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// Minimal .env loader (no dependency). Real environment variables win.
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i === -1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if (/^(['"]).*\1$/.test(val)) val = val.slice(1, -1);
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadDotEnv(path.join(ROOT, '.env'));

const env = process.env;
const resolve = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

const config = {
  root: ROOT,
  port: Number(env.PORT) || 3000,
  isProd: env.NODE_ENV === 'production',
  appUrl: env.APP_URL || 'http://localhost:3000',
  sessionTtlMs: 1000 * 60 * 60 * 24 * 14, // 14 days
  db: {
    client: env.DB_CLIENT || 'sqlite',
    sqliteFile: resolve(env.SQLITE_FILE || './data/yearbook.sqlite'),
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT) || 3306,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  },
  storage: {
    driver: env.STORAGE_DRIVER || 'local',
    localDir: resolve(env.LOCAL_STORAGE_DIR || './data/media'),
    r2: {
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
    },
  },
};

module.exports = config;
