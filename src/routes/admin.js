'use strict';
const express = require('express');
const auth = require('../auth');
const config = require('../config');
const { audit } = require('../audit');
const { suggestUsername, uniqueUsername, USERNAME_RE } = require('../usernames');
const { STATUSES, PLATFORMS, platformFor } = require('../links');
const { parseCsv } = require('../csv');
const { normalizePhone } = require('../phone');
const memberCache = require('../membercache');
const { getStorage } = require('../storage');
const gallery = require('../gallery');
const resets = require('../resets');
const mail = require('../mail');

module.exports = function adminRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin, auth.requireRole('admin'));
  r.use((req, res, next) => { res.locals.siteUrl = `${req.protocol}://${req.get('host')}`; next(); });

  const memberOptions = () => db('members').orderBy('card_no').select('id', 'name', 'category');

  r.get('/', async (req, res) => {
    const [users] = await db('users').count({ n: '*' });
    const [members] = await db('members').count({ n: '*' });
    const [pending] = await db('users').where({ must_change_password: true }).count({ n: '*' });
    const [links] = await db('profile_links').where({ status: 'pending' }).count({ n: '*' });
    const [photos] = await db('photo_uploads').where({ status: 'pending' }).count({ n: '*' });
    const [shots] = await db('gallery_photos').where({ status: 'pending' }).count({ n: '*' });
    const [notes] = await db('wall_notes').where({ status: 'pending' }).count({ n: '*' });
    const forgotten = (await resets.waiting(db)).length;
    const recent = await db('audit_log').orderBy('id', 'desc').limit(8);
    res.render('admin/index', {
      title: 'Admin', counts: { users: users.n, members: members.n, pending: pending.n, links: links.n, photos: photos.n, gallery: Number(shots.n), notes: Number(notes.n), forgotten }, recent,
    });
  });

  // ---- Accounts ----
  r.get('/users', async (req, res) => {
    const users = await db('users as u').leftJoin('members as m', 'm.id', 'u.member_id')
      .orderBy([{ column: 'u.role' }, { column: 'u.username' }])
      .select('u.*', 'm.name as member_name');
    const linked = new Set(users.map((u) => u.member_id).filter(Boolean));
    const [{ n: unlinked }] = await db('members').where({ category: 'student' })
      .whereNotIn('id', [...linked, ...config.inMemoriam, '__none__']).count({ n: '*' });
    res.render('admin/users', { title: 'Accounts', users, unlinked, flash: req.query.flash || null });
  });

  r.get('/users/new', async (req, res) => {
    res.render('admin/user-form', { title: 'New account', u: { role: 'classmate' }, members: await memberOptions(), error: null, isNew: true });
  });

  r.post('/users', async (req, res) => {
    const members = await memberOptions();
    const form = {
      username: String(req.body.username || '').trim().toLowerCase(),
      display_name: String(req.body.display_name || '').trim(),
      role: req.body.role,
      member_id: req.body.member_id || null,
    };
    const fail = (error) => res.status(400).render('admin/user-form', { title: 'New account', u: form, members, error, isNew: true });
    if (form.member_id && !form.display_name) {
      const m = members.find((x) => x.id === form.member_id);
      if (m) form.display_name = m.name;
    }
    if (!form.username && form.display_name) form.username = await uniqueUsername(db, suggestUsername(form.display_name));
    if (!USERNAME_RE.test(form.username)) return fail('Usernames are 3 to 60 lowercase letters, numbers, dots, dashes or underscores.');
    if (!form.display_name) return fail('Enter the person\'s name.');
    if (!auth.ROLES.includes(form.role)) return fail('Choose a role.');
    if (await db('users').where({ username: form.username }).first()) return fail('That username is taken.');
    if (form.member_id && await db('users').where({ member_id: form.member_id }).first()) return fail('That classmate already has an account.');

    const password = auth.tempPassword();
    await db('users').insert({ ...form, password_hash: await auth.hashPassword(password), must_change_password: true });
    await audit(db, req, 'user_created', form.username, { role: form.role });
    res.render('admin/credentials', { title: 'Account created', creds: [{ username: form.username, display_name: form.display_name, password }], csv: null });
  });

  // Creates one classmate account for every graduate who has none yet.
  r.post('/users/bulk-classmates', async (req, res) => {
    const linked = (await db('users').whereNotNull('member_id').select('member_id')).map((x) => x.member_id);
    const todo = await db('members').where({ category: 'student' }).whereNotIn('id', [...linked, ...config.inMemoriam, '__none__']).orderBy('card_no');
    const creds = [];
    for (const m of todo) {
      const username = await uniqueUsername(db, suggestUsername(m.name));
      const password = auth.tempPassword();
      await db('users').insert({
        username, display_name: m.name, role: 'classmate', member_id: m.id,
        password_hash: await auth.hashPassword(password), must_change_password: true,
      });
      creds.push({ username, display_name: m.name, password });
    }
    await audit(db, req, 'bulk_classmates_created', null, { count: creds.length });
    const csv = ['name,username,temporary_password', ...creds.map((c) => `"${c.display_name.replace(/"/g, '""')}",${c.username},${c.password}`)].join('\n');
    res.render('admin/credentials', { title: `${creds.length} classmate accounts created`, creds, csv });
  });

  r.get('/users/:id', async (req, res) => {
    const u = await db('users').where({ id: req.params.id }).first();
    if (!u) return res.status(404).render('error', { title: 'Not found', message: 'No such account.' });
    res.render('admin/user-form', { title: `Edit ${u.username}`, u, members: await memberOptions(), error: null, isNew: false });
  });

  r.post('/users/:id', async (req, res) => {
    const u = await db('users').where({ id: req.params.id }).first();
    if (!u) return res.status(404).render('error', { title: 'Not found', message: 'No such account.' });
    const members = await memberOptions();
    const update = {
      display_name: String(req.body.display_name || '').trim(),
      role: req.body.role,
      member_id: req.body.member_id || null,
      locked: req.body.locked === 'on',
    };
    const fail = (error) => res.status(400).render('admin/user-form', { title: `Edit ${u.username}`, u: { ...u, ...update }, members, error, isNew: false });
    if (!update.display_name) return fail('Enter the person\'s name.');
    if (!auth.ROLES.includes(update.role)) return fail('Choose a role.');
    if (u.id === req.user.id && (update.role !== 'admin' || update.locked)) return fail('You cannot remove your own admin role or lock yourself out.');
    if (update.member_id && await db('users').where({ member_id: update.member_id }).whereNot({ id: u.id }).first()) return fail('That classmate is already linked to another account.');
    await db('users').where({ id: u.id }).update({ ...update, updated_at: new Date() });
    if (update.locked) await auth.destroyUserSessions(db, u.id);
    await audit(db, req, 'user_updated', u.username, { role: update.role, locked: update.locked, member_id: update.member_id });
    res.redirect('/admin/users?flash=' + encodeURIComponent(`Saved ${u.username}.`));
  });

  r.post('/users/:id/reset-password', async (req, res) => {
    const u = await db('users').where({ id: req.params.id }).first();
    if (!u) return res.status(404).render('error', { title: 'Not found', message: 'No such account.' });
    const password = auth.tempPassword();
    await db('users').where({ id: u.id }).update({ password_hash: await auth.hashPassword(password), must_change_password: true, updated_at: new Date() });
    await auth.destroyUserSessions(db, u.id);
    await resets.close(db, u.id, 'replaced');
    await audit(db, req, 'password_reset', u.username);
    const member = u.member_id ? await db('members').where({ id: u.member_id }).first() : null;
    res.render('admin/credentials', { title: 'New login details', creds: [{ username: u.username, display_name: u.display_name, password, phone: member && member.phone }], csv: null });
  });

  // ---- Forgotten passwords ----
  // ?for=username comes from the WhatsApp message: that request is listed first and marked.
  const resetsPage = async (res, link = null, asked = '', note = {}) => res.status(note.error ? 400 : 200).render('admin/resets', {
    number: await resets.adminWhatsApp(db), flash: note.flash || null, error: note.error || null,
    title: 'Forgotten passwords', rows: (await resets.waiting(db)).sort((a, b) => (b.username === asked) - (a.username === asked)), asked, link, hours: resets.LINK_HOURS, mailReady: mail.isReady(),
  });

  r.get('/resets', (req, res) => resetsPage(res, null, String(req.query.for || '').toLowerCase().slice(0, 60)));

  r.post('/resets/number', async (req, res) => {
    const typed = String(req.body.number || '').trim();
    const phone = normalizePhone(typed);
    if (typed && !phone) return resetsPage(res, null, '', { error: 'That number does not look right. Use +91 and ten digits.' });
    await resets.setAdminWhatsApp(db, phone);
    await audit(db, req, 'admin_whatsapp_set', null, { set: Boolean(phone) });
    await resetsPage(res, null, '', { flash: phone ? 'Number saved.' : 'Saved number removed.' });
  });

  r.post('/resets/:id/:action', async (req, res) => {
    const row = (await resets.waiting(db)).find((x) => String(x.id) === req.params.id);
    if (!row || !['link', 'dismiss'].includes(req.params.action)) return res.status(404).render('error', { title: 'Not found', message: 'No such request.' });
    if (req.params.action === 'dismiss') {
      await db('password_resets').where({ id: row.id }).update({ status: 'dismissed', token_hash: null });
      await audit(db, req, 'reset_dismissed', row.username);
      return res.redirect('/admin/resets');
    }
    const url = `${res.locals.siteUrl}/reset/${await resets.createToken(db, row.id)}`;
    await audit(db, req, 'reset_link_created', row.username);
    const message = [`Hi ${row.display_name.split(' ')[0]}, here is your link to choose a new yearbook password.`, url, `Your username is ${row.username}. The link works once, for ${resets.LINK_HOURS} hours.`].join('\n');
    res.set('Cache-Control', 'no-store');
    await resetsPage(res, { name: row.display_name, phone: row.phone, message });
  });

  // ---- Profile links review ----
  r.get('/links', async (req, res) => {
    const show = STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const rows = await db('profile_links as l').join('members as m', 'm.id', 'l.member_id')
      .where('l.status', show).orderBy([{ column: 'm.card_no' }, { column: 'l.confidence', order: 'desc' }])
      .select('l.*', 'm.name as member_name');
    const counts = Object.fromEntries((await db('profile_links').select('status').count({ n: '*' }).groupBy('status')).map((x) => [x.status, Number(x.n)]));
    res.render('admin/links', { title: 'Profile links', rows, show, counts, platforms: PLATFORMS, flash: req.query.flash || null });
  });

  // Paste the profile-search CSV. Everything lands as 'pending' (admins only) until someone confirms it.
  r.post('/links/import', async (req, res) => {
    let rows;
    try { rows = parseCsv(String(req.body.csv || '')); } catch { rows = []; }
    let added = 0, skipped = 0;
    for (const x of rows) {
      const url = x.verified_profile_url || x.candidate_url;
      const platform = url && platformFor(url);
      if (!url) continue;
      if (!platform || !(await db('members').where({ id: x.member_id }).first())) { skipped++; continue; }
      if (await db('profile_links').where({ member_id: x.member_id, url }).first()) { skipped++; continue; }
      await db('profile_links').insert({ member_id: x.member_id, platform, url, confidence: x.confidence ? Number(x.confidence) : null, evidence: x.evidence || null, source: 'profile-search', status: 'pending' });
      added++;
    }
    await audit(db, req, 'links_imported', null, { added, skipped });
    res.redirect('/admin/links?status=pending&flash=' + encodeURIComponent('Added ' + added + ' for review, skipped ' + skipped + '.'));
  });

  r.post('/links/:id', async (req, res) => {
    const to = { confirm: 'confirmed', hide: 'rejected', restore: 'pending' }[req.body.action];
    const link = await db('profile_links').where({ id: req.params.id }).first();
    if (!link || !to) return res.status(404).render('error', { title: 'Not found', message: 'No such link.' });
    await db('profile_links').where({ id: link.id }).update({ status: to, reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
    await audit(db, req, `link_${to}`, link.member_id, { url: link.url });
    const back = typeof req.body.back === 'string' && req.body.back.startsWith('/') && !req.body.back.startsWith('//') ? req.body.back : '/admin/links';
    res.redirect(back);
  });

  // ---- WhatsApp numbers ----
  r.get('/phones', async (req, res) => {
    const [{ n }] = await db('members').whereNotNull('phone').count({ n: '*' });
    res.render('admin/phones', { title: 'WhatsApp numbers', have: Number(n), flash: req.query.flash || null });
  });

  r.post('/phones/import', async (req, res) => {
    let rows;
    try { rows = parseCsv(String(req.body.csv || '')); } catch { rows = []; }
    let saved = 0, skipped = 0;
    for (const x of rows) {
      const phone = normalizePhone(x.phone);
      if (!phone || !(await db('members').where({ id: x.member_id }).first())) { skipped++; continue; }
      await db('members').where({ id: x.member_id }).update({ phone, updated_at: new Date() });
      saved++;
    }
    memberCache.clear();
    await audit(db, req, 'phones_imported', null, { saved, skipped });
    res.redirect('/admin/phones?flash=' + encodeURIComponent('Saved ' + saved + ' numbers, skipped ' + skipped + '.'));
  });

  // ---- Load the original 1998 pictures (the extracted_photos folder) ----
  r.get('/originals', async (req, res) => {
    const [{ n }] = await db('members').where('photo_key', 'like', 'originals/%').count({ n: '*' });
    res.render('admin/originals', { title: 'Original photos', have: Number(n) });
  });

  r.post('/originals/:id', express.raw({ type: 'image/jpeg', limit: 5 * 1024 * 1024 }), async (req, res) => {
    const m = await db('members').where({ id: req.params.id }).first();
    if (!m || !/^(student|leader)_\d+$/.test(m.id)) return res.status(404).json({ ok: false, message: 'No such profile' });
    let jpeg;
    try { jpeg = await require('sharp')(req.body).rotate().jpeg({ quality: 92 }).toBuffer(); } catch { return res.status(422).json({ ok: false, message: 'Not a readable picture' }); }
    const key = 'originals/' + m.id + '.jpg';
    await getStorage().put(key, jpeg);
    await db('members').where({ id: m.id }).update({ photo_key: key, updated_at: new Date() });
    memberCache.clear();
    res.json({ ok: true });
  });

  // ---- Uploaded photos waiting for approval ----
  r.get('/photos', async (req, res) => {
    const rows = await db('photo_uploads as p').join('members as m', 'm.id', 'p.member_id')
      .where('p.status', 'pending').orderBy('p.id')
      .select('p.*', 'm.name as member_name', 'm.photo_key', 'm.now_photo_key');
    for (const p of rows) p.current_key = p.kind === 'now' ? p.now_photo_key : p.photo_key;
    res.render('admin/photos', { title: 'Photos to approve', rows, flash: req.query.flash || null });
  });

  r.post('/photos/:id', async (req, res) => {
    const up = await db('photo_uploads').where({ id: req.params.id, status: 'pending' }).first();
    if (!up) return res.redirect('/admin/photos?flash=' + encodeURIComponent('That photo was already handled.'));
    if (req.body.action === 'approve') {
      const buf = await getStorage().read(up.key);
      if (!buf) return res.redirect('/admin/photos?flash=' + encodeURIComponent('The uploaded file is missing. Ask for a new one.'));
      const isNow = up.kind === 'now';
      const key = up.key.replace('uploads-pending/', isNow ? 'portraits-now/' : 'portraits-user/');
      await getStorage().put(key, buf);
      if (isNow) {
        const before = await db('members').where({ id: up.member_id }).first('now_photo_key');
        await db('members').where({ id: up.member_id }).update({ now_photo_key: key, updated_at: new Date() });
        await getStorage().remove(up.key);
        if (before.now_photo_key) await getStorage().remove(before.now_photo_key);
      } else {
        await db('members').where({ id: up.member_id }).update({ photo_key: key, photo_ai_key: null, photo_style: 'original', updated_at: new Date() });
      }
      await db('photo_uploads').where({ id: up.id }).update({ key, status: 'approved', reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
      memberCache.clear();
      await audit(db, req, 'photo_approved', up.member_id);
      return res.redirect('/admin/photos?flash=' + encodeURIComponent(isNow ? 'Approved. It is now on their page.' : 'Approved. It is now their profile photo.'));
    }
    if (req.body.action === 'reject') {
      const note = String(req.body.note || '').trim().slice(0, 200) || (up.kind === 'now' ? 'Not suitable. Please upload a clear recent photo of yourself.' : 'Not suitable. Please upload a clear head-and-shoulders photo from your college days.');
      if (up.kind === 'now') await getStorage().remove(up.key);
      await db('photo_uploads').where({ id: up.id }).update({ status: 'rejected', note, reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
      await audit(db, req, 'photo_rejected', up.member_id);
      return res.redirect('/admin/photos?flash=' + encodeURIComponent('Rejected. They will see the reason on their page.'));
    }
    res.redirect('/admin/photos');
  });

  // ---- Gallery photos waiting for approval ----
  r.get('/gallery', async (req, res) => {
    const waiting = () => db('gallery_photos').where({ status: 'pending' });
    const [{ n }] = await waiting().count({ n: '*' });
    const rows = await waiting().orderBy('id').limit(60);
    res.render('admin/gallery', { title: 'Gallery photos', rows, total: Number(n), years: { ...gallery.yearList(), ...gallery.OLD_YEARS }, labels: gallery.CATEGORIES, flash: req.query.flash || null });
  });

  r.post('/gallery', async (req, res) => {
    const done = (msg) => res.redirect('/admin/gallery?flash=' + encodeURIComponent(msg));
    const ids = [].concat(req.body.id || []).map(Number).filter(Number.isInteger);
    const status = { approve: 'approved', reject: 'rejected' }[req.body.action];
    if (!ids.length || !status) return done('Tick at least one photo.');
    const note = status === 'rejected' ? String(req.body.note || '').trim().slice(0, 200) || 'Not suitable for the yearbook.' : null;
    const count = await db('gallery_photos').whereIn('id', ids).where({ status: 'pending' })
      .update({ status, note, reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
    await audit(db, req, 'gallery_' + status, null, { ids });
    done(`${count} photo${count === 1 ? '' : 's'} ${status}.`);
  });

  // ---- Signing wall notes waiting for approval ----
  r.get('/wall', async (req, res) => {
    const [{ n }] = await db('wall_notes').where({ status: 'pending' }).count({ n: '*' });
    const rows = await db('wall_notes as w').leftJoin('members as m', 'm.id', 'w.to_member')
      .where('w.status', 'pending').orderBy('w.id').limit(60).select('w.*', 'm.name as to_name');
    res.render('admin/wall', { title: 'Notes to approve', rows, total: Number(n), flash: req.query.flash || null });
  });

  r.post('/wall', async (req, res) => {
    const done = (msg) => res.redirect('/admin/wall?flash=' + encodeURIComponent(msg));
    const ids = [].concat(req.body.id || []).map(Number).filter(Number.isInteger);
    const status = { approve: 'approved', reject: 'rejected' }[req.body.action];
    if (!ids.length || !status) return done('Tick at least one note.');
    const count = await db('wall_notes').whereIn('id', ids).where({ status: 'pending' }).update({ status, updated_at: new Date() });
    await audit(db, req, 'wall_' + status, null, { ids });
    done(`${count} note${count === 1 ? '' : 's'} ${status}.`);
  });

  // ---- Audit log ----
  r.get('/audit', async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const rows = await db('audit_log').orderBy('id', 'desc').limit(100).offset((page - 1) * 100);
    res.render('admin/audit', { title: 'Activity log', rows, page });
  });

  return r;
};
