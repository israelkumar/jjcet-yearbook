'use strict';
const express = require('express');
const auth = require('../auth');
const { presentMember } = require('../members');
const { getStorage, validKey } = require('../storage');

module.exports = function yearbookRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin);

  const setting = async (key, fallback) => {
    const row = await db('settings').where({ key }).first();
    return row ? row.value : fallback;
  };

  r.get('/', async (req, res) => {
    const [{ n: classCount }] = await db('members').where({ category: 'student' }).count({ n: '*' });
    res.render('home', {
      title: 'Home',
      coverKey: await setting('cover_key', null),
      campusKey: await setting('campus_key', null),
      classCount,
      welcome: req.query.welcome === '1',
    });
  });

  r.get('/class', async (req, res) => {
    const rows = await db('members').orderBy('card_no');
    const people = rows.map((m) => presentMember(m, req.user));
    res.render('class', {
      title: 'The class',
      leaders: people.filter((p) => p.category === 'leadership'),
      students: people.filter((p) => p.category === 'student'),
    });
  });

  r.get('/class/:id', async (req, res) => {
    const rows = await db('members').where({ category: 'student' }).orderBy('card_no').select('id', 'name');
    const row = await db('members').where({ id: req.params.id }).first();
    if (!row) return res.status(404).render('error', { title: 'Not found', message: 'No classmate with that link.' });
    const i = rows.findIndex((x) => x.id === row.id);
    res.render('member', {
      title: row.name,
      m: presentMember(row, req.user),
      prev: i > 0 ? rows[i - 1] : null,
      next: i >= 0 && i < rows.length - 1 ? rows[i + 1] : null,
    });
  });

  r.get('/booklet', async (req, res) => {
    const pages = await db('booklet_pages').orderBy('page_no');
    res.render('booklet', { title: 'Original 1998 booklet', pages });
  });

  // All photos go through here so only signed-in users can see them.
  r.get('/media/*key', async (req, res) => {
    const key = [].concat(req.params.key).join('/');
    if (!validKey(key)) return res.status(400).end();
    const sent = await getStorage().send(key, res);
    if (!sent) res.status(404).end();
  });

  return r;
};
