'use strict';
// Chapter 12, the signing wall. A note is for the whole batch or for one classmate.
// Signed-in people write under their own name; the classmate it is addressed to can hide it.
const express = require('express');
const auth = require('../auth');
const wall = require('../wall');
const memberCache = require('../membercache');
const { audit } = require('../audit');

const PAGE = 50;

module.exports = function wallRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin);
  // Where to go back to: the classmate's page if that is where the form was, otherwise the wall.
  const back = (res, note, from, done) => res.redirect(from === 'profile' && note.to_member
    ? `/class/${encodeURIComponent(note.to_member)}?wall=${done}#wall`
    : `/wall?done=${done}`);
  const find = (req) => db('wall_notes').where({ id: Number(req.params.id) || 0 }).first();
  const notAllowed = (res) => res.status(403).render('error', { title: 'Not allowed', message: 'You cannot change that note.' });

  r.get('/wall', async (req, res) => {
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const students = (await memberCache.all(db)).filter((m) => m.category === 'student');
    const { notes, total } = await wall.notesFor(db, req.user, { page, size: PAGE });
    res.render('wall', {
      title: 'Signing wall', notes, students, page, pages: Math.max(1, Math.ceil(total / PAGE)),
      canWrite: wall.canWrite(req.user), max: wall.MAX_LENGTH, done: wall.MESSAGES[req.query.done] ? req.query.done : null, messages: wall.MESSAGES,
    });
  });

  r.post('/wall', async (req, res) => {
    if (!wall.canWrite(req.user)) return res.status(403).render('error', { title: 'Not allowed', message: 'Sign in with your own account to sign the wall.' });
    const to = String(req.body.to || '');
    const member = to ? await db('members').where({ id: to, category: 'student' }).first('id') : null;
    const note = { to_member: member ? member.id : null };
    const body = String(req.body.body || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (to && !member) return back(res, note, null, 'empty');
    if (!body) return back(res, note, req.body.from, 'empty');
    if (body.length > wall.MAX_LENGTH) return back(res, note, req.body.from, 'long');
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ n }] = await db('wall_notes').where({ author_id: req.user.id }).where('created_at', '>', since).count({ n: '*' });
    if (Number(n) >= wall.PER_DAY) return back(res, note, req.body.from, 'limit');
    const now = new Date();
    const status = req.user.role === 'admin' ? 'approved' : 'pending';
    await db('wall_notes').insert({ ...note, body, status, author_id: req.user.id, author_name: req.user.displayName, author_member: req.user.memberId || null, created_at: now, updated_at: now });
    await audit(db, req, 'wall_signed', note.to_member || 'batch');
    back(res, note, req.body.from, status === 'approved' ? 'added' : 'waiting');
  });

  // Hide or show again: only the classmate it is addressed to, or an admin.
  r.post('/wall/:id/hide', async (req, res) => {
    const note = await find(req);
    if (!note) return res.redirect('/wall');
    if (!wall.canHide(req.user, note)) return notAllowed(res);
    const hidden = req.body.hidden === '1';
    await db('wall_notes').where({ id: note.id }).update({ hidden, updated_at: new Date() });
    await audit(db, req, hidden ? 'wall_hidden' : 'wall_shown', note.to_member || 'batch', { id: note.id });
    back(res, note, req.body.from, hidden ? 'hidden' : 'shown');
  });

  // Delete for good: the person who wrote it, or an admin.
  r.post('/wall/:id/delete', async (req, res) => {
    const note = await find(req);
    if (!note) return res.redirect('/wall');
    if (!wall.canDelete(req.user, note)) return notAllowed(res);
    await db('wall_notes').where({ id: note.id }).del();
    await audit(db, req, 'wall_deleted', note.to_member || 'batch', { id: note.id });
    back(res, note, req.body.from, 'removed');
  });

  return r;
};
