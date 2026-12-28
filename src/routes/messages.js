'use strict';
// Chapter 03: messages from the college's leaders, heads of department and faculty.
// An admin types them in; nothing is written on anyone's behalf.
const crypto = require('node:crypto');
const express = require('express');
const auth = require('../auth');
const gallery = require('../gallery');
const memberCache = require('../membercache');
const { getStorage } = require('../storage');
const { audit } = require('../audit');

// Page order follows this list.
const ROLES = {
  current_chairman: 'Current Chairman', vice_chairman: 'Vice Chairman', director: 'Director', former_director: 'Former Director',
  principal: 'Principal', vice_principal: 'Vice Principal', hod: 'Head of Department', faculty: 'Faculty',
};
// Suggestions only; any department name can be typed.
const DEPARTMENTS = ['Mechanical Engineering', 'Civil Engineering', 'Electrical and Electronics Engineering', 'Electronics and Communication Engineering',
  'Computer Science and Engineering', 'Information Technology', 'Mathematics', 'Physics', 'Chemistry', 'English'];
const line = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

function read(body) {
  const m = {
    role: Object.hasOwn(ROLES, body.role) ? body.role : null,
    name: line(body.name, 120),
    detail: line(body.detail, 120) || null,
    department: body.role === 'hod' ? line(body.department, 120) || null : null,
    body: String(body.body || '').replace(/\r\n/g, '\n').trim().slice(0, 6000),
  };
  return m.role && m.name && m.body ? m : null;
}

module.exports = function messageRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin);
  const admin = auth.requireRole('admin');
  const find = (req) => db('messages').where({ id: Number(req.params.id) || 0 }).first();
  const back = (res, done, id) => res.redirect(`/messages?done=${done}${id ? '#m' + id : ''}`);

  r.get('/messages', async (req, res) => {
    const order = Object.keys(ROLES);
    const rows = (await db('messages').orderBy('id')).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
    // Someone who is also in the 1998 booklet gets that portrait until a photo is added.
    const leaders = (await memberCache.all(db)).filter((m) => m.category === 'leadership' && m.photo_key);
    const messages = rows.map((m) => {
      const old = leaders.find((l) => l.name === m.name);
      return { ...m, photo: m.photo_key || (old && old.photo_key) || null };
    });
    res.render('messages', { title: 'Messages', messages, roles: ROLES, departments: DEPARTMENTS, done: ['saved', 'removed', 'incomplete'].includes(req.query.done) ? req.query.done : null });
  });

  r.post('/messages', admin, async (req, res) => {
    const m = read(req.body);
    if (!m) return back(res, 'incomplete');
    const now = new Date();
    const [row] = await db('messages').insert({ ...m, created_at: now, updated_at: now }).returning('id');
    const id = typeof row === 'object' ? row.id : row;
    await audit(db, req, 'message_saved', m.role, { id });
    back(res, 'saved', id);
  });

  r.post('/messages/:id', admin, async (req, res) => {
    const old = await find(req);
    if (!old) return back(res, 'removed');
    const m = read(req.body);
    if (!m) return back(res, 'incomplete', old.id);
    await db('messages').where({ id: old.id }).update({ ...m, updated_at: new Date() });
    await audit(db, req, 'message_saved', m.role, { id: old.id });
    back(res, 'saved', old.id);
  });

  r.post('/messages/:id/delete', admin, async (req, res) => {
    const old = await find(req);
    if (old) {
      if (old.photo_key) await getStorage().remove(old.photo_key);
      await db('messages').where({ id: old.id }).del();
      await audit(db, req, 'message_removed', old.role, { id: old.id });
    }
    back(res, 'removed');
  });

  r.post('/messages/:id/photo', admin, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: gallery.MAX_BYTES }), async (req, res) => {
    const old = await find(req);
    if (!old) return res.status(404).json({ ok: false, message: 'That message no longer exists.' });
    const out = await gallery.clean(Buffer.isBuffer(req.body) ? req.body : null);
    if (!out.ok) return res.status(out.status).json({ ok: false, message: out.message });
    const key = `messages/${crypto.randomBytes(10).toString('hex')}.jpg`;
    await getStorage().put(key, out.jpeg);
    await db('messages').where({ id: old.id }).update({ photo_key: key, updated_at: new Date() });
    if (old.photo_key) await getStorage().remove(old.photo_key);
    await audit(db, req, 'message_photo', old.role, { id: old.id });
    res.json({ ok: true, message: 'Photo added.' });
  });

  return r;
};
