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
  // The classmate shown in front of the home globe (member id).
  // Classmates we have lost. Comma-separated member ids; edit here or set IN_MEMORIAM_IDS.
  inMemoriam: (process.env.IN_MEMORIAM_IDS || 'student_09,student_21').split(',').map((s) => s.trim()).filter(Boolean),
  featuredId: process.env.FEATURED_MEMBER_ID || 'student_08',
  // Shared passcode for the phone keypad (YEARBOOK_PIN, 4 to 8 digits). Unset = keypad off.
  // It signs people in as the limited "guest" account, never as an admin.
  pin: /^\d{4,8}$/.test(process.env.YEARBOOK_PIN || '') ? process.env.YEARBOOK_PIN : null,
  // The admin's WhatsApp number, offered to people who forgot their password. Unset = no button.
  adminWhatsApp: require('./phone').normalizePhone(env.ADMIN_WHATSAPP),
  // Email that tells the admin someone forgot their password.
  mail: {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT) || 465,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.MAIL_FROM || env.SMTP_USER,
    to: env.ADMIN_EMAIL,
  },
  db: {
    client: env.DB_CLIENT || 'sqlite', // sqlite | postgres | mysql
    url: env.DATABASE_URL, // postgres connection string (Supabase: Connect > Session pooler)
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
    // Any S3-compatible store: Supabase Storage (default plan) or Cloudflare R2.
    s3: {
      endpoint: env.S3_ENDPOINT || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined),
      region: env.S3_REGION || 'auto',
      accessKeyId: env.S3_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY,
      bucket: env.S3_BUCKET || env.R2_BUCKET,
    },
  },
};

module.exports = config;
