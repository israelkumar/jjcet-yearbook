'use strict';
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const config = require('./config');

const COOKIE = 'yb_session';
const ROLES = ['admin', 'editor', 'classmate', 'guest'];
const ROLE_LABELS = { admin: 'Admin', editor: 'Editor', classmate: 'Classmate', guest: 'Guest' };
const MIN_PASSWORD = 10;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function hashPassword(pw) {
  return bcrypt.hash(pw, 12);
}
async function verifyPassword(pw, hash) {
  return bcrypt.compare(pw, hash);
}

// Readable temporary password, e.g. "k7mp-2xqa-9rfd" (no 0/o/1/l).
function tempPassword() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += alphabet[bytes[i] % alphabet.length];
    if (i === 3 || i === 7) out += '-';
  }
  return out;
}

function passwordProblem(pw, username) {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (pw.length > 200) return 'That password is too long.';
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Do not include your username in the password.';
  return null;
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
    maxAge: config.sessionTtlMs,
  };
}

async function createSession(db, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  await db('sessions').insert({
    id_hash: sha256(token),
    user_id: userId,
    csrf_token: csrf,
    expires_at: new Date(Date.now() + config.sessionTtlMs),
  });
  res.cookie(COOKIE, token, cookieOptions());
}

async function destroySession(db, req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) await db('sessions').where({ id_hash: sha256(token) }).del();
  res.clearCookie(COOKIE, { path: '/' });
}

async function destroyUserSessions(db, userId) {
  await db('sessions').where({ user_id: userId }).del();
}

// Loads req.user and req.csrfToken from the session cookie.
function sessionMiddleware(db) {
  return async (req, res, next) => {
    try {
      const token = parseCookies(req.headers.cookie)[COOKIE];
      if (token) {
        const row = await db('sessions as s')
          .join('users as u', 'u.id', 's.user_id')
          .where('s.id_hash', sha256(token))
          .first('s.csrf_token', 's.expires_at', 'u.id', 'u.username', 'u.display_name', 'u.role',
            'u.must_change_password', 'u.locked', 'u.member_id');
        if (row && new Date(row.expires_at) > new Date() && !row.locked) {
          req.user = {
            id: row.id, username: row.username, displayName: row.display_name, role: row.role,
            mustChangePassword: Boolean(row.must_change_password), memberId: row.member_id,
          };
          req.csrfToken = row.csrf_token;
        } else if (row) {
          await db('sessions').where({ id_hash: sha256(token) }).del();
          res.clearCookie(COOKIE, { path: '/' });
        }
      }
      res.locals.user = req.user || null;
      res.locals.csrfToken = req.csrfToken || '';
      res.locals.roleLabels = ROLE_LABELS;
      next();
    } catch (err) {
      next(err);
    }
  };
}

// Every state-changing request from a logged-in user must carry the session's CSRF token.
function csrfProtect(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.user) return next(); // login form is protected by SameSite + rate limiting
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
  const ok = sent && req.csrfToken && sent.length === req.csrfToken.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(req.csrfToken));
  if (!ok) return res.status(403).render('error', { title: 'Session expired', message: 'Your form expired. Go back, reload the page and try again.' });
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  if (req.user.mustChangePassword && !req.path.startsWith('/account/password') && req.path !== '/logout') {
    return res.redirect('/account/password');
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).render('error', { title: 'Not allowed', message: 'You do not have access to this page.' });
    }
    next();
  };
}

// Simple in-memory login limiter: 8 failures per IP+username, or 30 per IP, per 15 minutes.
const failures = new Map();
const WINDOW = 15 * 60 * 1000;
function limiterKey(...parts) { return parts.join('|'); }
function tooMany(ip, username) {
  const now = Date.now();
  const check = (key, max) => {
    const e = failures.get(key);
    if (!e || now - e.start > WINDOW) return false;
    return e.count >= max;
  };
  return check(limiterKey(ip, username), 8) || check(limiterKey(ip), 30);
}
function recordFailure(ip, username) {
  const now = Date.now();
  for (const key of [limiterKey(ip, username), limiterKey(ip)]) {
    const e = failures.get(key);
    if (!e || now - e.start > WINDOW) failures.set(key, { start: now, count: 1 });
    else e.count++;
  }
}
function clearFailures(ip, username) { failures.delete(limiterKey(ip, username)); }

// Passcode limiter: a 4-digit code can be brute-forced, so it is stricter than passwords.
// 6 wrong tries per IP per 15 minutes, and 300 across everyone per hour.
const pinFails = new Map();
let pinGlobal = { start: 0, count: 0 };
const PIN_WINDOW = 15 * 60 * 1000;
const PIN_GLOBAL_WINDOW = 60 * 60 * 1000;
function pinTooMany(ip) {
  const now = Date.now();
  const e = pinFails.get(ip);
  if (e && now - e.start <= PIN_WINDOW && e.count >= 6) return true;
  return now - pinGlobal.start <= PIN_GLOBAL_WINDOW && pinGlobal.count >= 300;
}
function pinFailure(ip) {
  const now = Date.now();
  const e = pinFails.get(ip);
  if (!e || now - e.start > PIN_WINDOW) pinFails.set(ip, { start: now, count: 1 }); else e.count++;
  if (now - pinGlobal.start > PIN_GLOBAL_WINDOW) pinGlobal = { start: now, count: 1 }; else pinGlobal.count++;
}
function pinSuccess(ip) { pinFails.delete(ip); }

module.exports = {
  ROLES, ROLE_LABELS, MIN_PASSWORD, hashPassword, verifyPassword, tempPassword, passwordProblem,
  createSession, destroySession, destroyUserSessions, sessionMiddleware, csrfProtect,
  requireLogin, requireRole, tooMany, recordFailure, clearFailures, pinTooMany, pinFailure, pinSuccess,
};
