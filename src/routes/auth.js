'use strict';
const express = require('express');
const auth = require('../auth');
const { audit } = require('../audit');

module.exports = function authRoutes(db) {
  const r = express.Router();

  const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');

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
    res.redirect(user.must_change_password ? '/account/password' : next);
  });

  r.post('/logout', async (req, res) => {
    await auth.destroySession(db, req, res);
    res.redirect('/login');
  });

  r.get('/account/password', auth.requireLogin, (req, res) => {
    res.render('password', { title: 'Choose a password', error: null, forced: req.user.mustChangePassword, minLength: auth.MIN_PASSWORD });
  });

  r.post('/account/password', auth.requireLogin, async (req, res) => {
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
    // Sign out every other device, then start a fresh session here.
    await auth.destroyUserSessions(db, user.id);
    await auth.createSession(db, res, user.id);
    await audit(db, req, 'password_changed', user.username);
    res.redirect('/?welcome=1');
  });

  return r;
};
