'use strict';
const crypto = require('node:crypto');
const express = require('express');
const config = require('../config');
const auth = require('../auth');
const { audit } = require('../audit');
const mail = require('../mail');
const resets = require('../resets');
const { USERNAME_RE } = require('../usernames');

module.exports = function authRoutes(db) {
  const r = express.Router();

  const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');

  // Someone with a classmate profile lands on their own page; a link they followed (next) wins.
  const landing = (user, next) => (next !== '/' ? next : user.member_id ? '/class/' + encodeURIComponent(user.member_id) : '/');

  r.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('login', { title: 'Sign in', error: null, username: '', next: safeNext(req.query.next) });
  });

  r.post('/login', async (req, res) => {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const next = safeNext(req.body.next);
    const fail = (msg, status = 401) => res.status(status).render('login', { title: 'Sign in', error: msg, username, next });

    if (!username || !password) return fail('Enter your username and password.', 400);
    if (auth.tooMany(req.ip, username)) return fail('Too many attempts. Wait 15 minutes and try again.', 429);

    const user = await db('users').where({ username }).first();
    const ok = user && (await auth.verifyPassword(password, user.password_hash));
    if (!ok) {
      auth.recordFailure(req.ip, username);
      await audit(db, req, 'login_failed', username, { username });
      return fail('That username and password do not match.');
    }
    if (user.locked) {
      await audit(db, req, 'login_locked', username, { username });
      return fail('This account is locked. Contact the yearbook admin.', 403);
    }
    auth.clearFailures(req.ip, username);
    await db('users').where({ id: user.id }).update({ last_login_at: new Date() });
    await auth.createSession(db, res, user.id);
    req.user = { id: user.id, username: user.username };
    await audit(db, req, 'login', username);
    res.redirect(user.must_change_password ? '/account/password' : landing(user, next));
  });

  // Phone keypad. One shared passcode (env YEARBOOK_PIN) signs in as the limited "guest" account:
  // no admin pages, and 1998 addresses, guardians and birth years stay hidden. An admin can lock
  // the "pin-guest" account to switch the keypad off at once. Every try is in the activity log.
  const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
  async function pinGuest() {
    let u = await db('users').where({ username: 'pin-guest' }).first();
    if (!u) {
      await db('users').insert({
        username: 'pin-guest', display_name: 'Classmate (passcode)', role: 'guest',
        password_hash: await auth.hashPassword(crypto.randomBytes(32).toString('hex')), must_change_password: false, locked: false,
      });
      u = await db('users').where({ username: 'pin-guest' }).first();
    }
    return u;
  }
  r.post('/pin', async (req, res) => {
    if (!config.pin) return res.status(404).json({ ok: false, error: 'Passcode sign-in is off.' });
    const pin = String(req.body.pin || '');
    const next = safeNext(req.body.next);
    if (!/^\d{4,8}$/.test(pin)) return res.status(400).json({ ok: false, error: 'Enter the digits of the passcode.' });
    if (auth.pinTooMany(req.ip)) {
      await audit(db, req, 'pin_blocked', 'pin-guest', { username: 'pin-guest' });
      return res.status(429).json({ ok: false, error: 'Too many tries. Wait 15 minutes, or sign in with a username.' });
    }
    if (!crypto.timingSafeEqual(sha(pin), sha(config.pin))) {
      auth.pinFailure(req.ip);
      await audit(db, req, 'pin_failed', 'pin-guest', { username: 'pin-guest' });
      return res.status(401).json({ ok: false, error: 'Wrong passcode.' });
    }
    const user = await pinGuest();
    if (user.locked) return res.status(403).json({ ok: false, error: 'Passcode sign-in is switched off. Use a username.' });
    auth.pinSuccess(req.ip);
    req.user = { id: user.id, username: user.username };
    await Promise.all([
      db('users').where({ id: user.id }).update({ last_login_at: new Date() }),
      auth.createSession(db, res, user.id),
      audit(db, req, 'pin_login', 'pin-guest'),
    ]);
    res.json({ ok: true, next });
  });

  // ---- Forgotten password ----
  // At most 5 asks per address per hour. The answer never says whether the username exists.
  const asks = new Map();
  const tooManyAsks = (ip) => {
    const now = Date.now();
    const e = asks.get(ip);
    if (!e || now - e.start > 60 * 60 * 1000) { asks.set(ip, { start: now, count: 1 }); return false; }
    return ++e.count > 5;
  };
  const forgot = (res, data, status = 200) => res.status(status).render('forgot', { title: 'Forgot password', sent: false, error: null, whatsapp: null, ...data });

  r.get('/forgot', (req, res) => forgot(res));

  r.post('/forgot', async (req, res) => {
    const username = String(req.body.username || '').trim().toLowerCase().slice(0, 60);
    if (!username) return forgot(res, { error: 'Enter your username.' }, 400);
    if (tooManyAsks(req.ip)) return forgot(res, { error: 'Too many requests. Try again in an hour.' }, 429);
    const user = await db('users').where({ username }).first();
    if (user && !user.locked && user.role !== 'guest' && await resets.request(db, user.id)) {
      await audit(db, req, 'password_forgot', username, { username });
      // Not awaited, so a slow mail server cannot give away which usernames exist.
      mail.toAdmin('Yearbook: a password reset was asked for', [
        `${user.display_name} (${user.username}) asked to reset their yearbook password.`,
        '',
        `Create and send their link here: ${config.appUrl}/admin/resets`,
      ].join('\n')).catch((err) => console.warn('Could not email the admin:', err.message));
    }
    // Offered for any well-formed username, so it gives nothing away. The link opens the admin's list.
    const number = await resets.adminWhatsApp(db);
    const whatsapp = number && USERNAME_RE.test(username)
      ? `https://wa.me/${number}?text=` + encodeURIComponent([
        'I forgot my yearbook password. Please send me a reset link.',
        `Username: ${username}`,
        `${config.appUrl}/admin/resets?for=${encodeURIComponent(username)}`,
      ].join('\n'))
      : null;
    forgot(res, { sent: true, whatsapp });
  });

  const resetPage = (res, req, account, error = null, status = 200) => res.status(status).render('reset', {
    title: 'New password', account, token: req.params.token, error, minLength: auth.MIN_PASSWORD, hours: resets.LINK_HOURS,
  });

  r.get('/reset/:token', async (req, res) => {
    const account = await resets.find(db, req.params.token);
    res.set('Cache-Control', 'no-store');
    resetPage(res, req, account, null, account ? 200 : 410);
  });

  r.post('/reset/:token', async (req, res) => {
    const account = await resets.find(db, req.params.token);
    if (!account) return resetPage(res, req, null, null, 410);
    const { password, confirm } = req.body;
    if (password !== confirm) return resetPage(res, req, account, 'The two passwords do not match.', 400);
    const problem = auth.passwordProblem(password, account.username);
    if (problem) return resetPage(res, req, account, problem, 400);

    await db('users').where({ id: account.user_id }).update({
      password_hash: await auth.hashPassword(password), must_change_password: false, updated_at: new Date(),
    });
    await resets.close(db, account.user_id, 'used');
    await auth.destroyUserSessions(db, account.user_id);
    await auth.createSession(db, res, account.user_id);
    auth.clearFailures(req.ip, account.username);
    req.user = { id: account.user_id, username: account.username };
    await audit(db, req, 'password_reset_by_link', account.username);
    res.redirect(account.member_id ? '/class/' + encodeURIComponent(account.member_id) + '?welcome=1' : '/?welcome=1');
  });

  r.post('/logout', async (req, res) => {
    await auth.destroySession(db, req, res);
    res.redirect('/login');
  });

  // Guest accounts are shared, so nobody using one can change its password.
  const notGuest = (req, res, next) => (req.user.role === 'guest' && !req.user.mustChangePassword
    ? res.status(403).render('error', { title: 'Not allowed', message: 'The guest account cannot change its password.' }) : next());

  r.get('/account/password', auth.requireLogin, notGuest, (req, res) => {
    res.render('password', { title: 'Choose a password', error: null, forced: req.user.mustChangePassword, minLength: auth.MIN_PASSWORD });
  });

  r.post('/account/password', auth.requireLogin, notGuest, async (req, res) => {
    const { current, password, confirm } = req.body;
    const render = (error, status = 400) => res.status(status).render('password', {
      title: 'Choose a password', error, forced: req.user.mustChangePassword, minLength: auth.MIN_PASSWORD,
    });
    const user = await db('users').where({ id: req.user.id }).first();
    if (!(await auth.verifyPassword(String(current || ''), user.password_hash))) return render('Your current password is not right.');
    if (password !== confirm) return render('The two new passwords do not match.');
    const problem = auth.passwordProblem(password, user.username);
    if (problem) return render(problem);
    if (await auth.verifyPassword(password, user.password_hash)) return render('Choose a password different from the current one.');

    await db('users').where({ id: user.id }).update({
      password_hash: await auth.hashPassword(password), must_change_password: false, updated_at: new Date(),
    });
    await resets.close(db, user.id, 'used');
    // Sign out every other device, then start a fresh session here.
    await auth.destroyUserSessions(db, user.id);
    await auth.createSession(db, res, user.id);
    await audit(db, req, 'password_changed', user.username);
    res.redirect(user.member_id ? '/class/' + encodeURIComponent(user.member_id) + '?welcome=1' : '/?welcome=1');
  });

  return r;
};
