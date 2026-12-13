'use strict';
const express = require('express');
const auth = require('../auth');
const config = require('../config');
const { presentMember } = require('../members');
const { getStorage, validKey } = require('../storage');
const { linksFor } = require('../links');
const thumbs = require('../thumbs');

module.exports = function yearbookRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin);

  const CHAPTERS = [
    { no: 1, title: 'Cover and dedication', text: 'The title, the crest, and those we remember' },
    { no: 3, title: 'Messages', text: 'From the Chairman, Director, HoD and faculty' },
    { no: 4, title: 'Our college', text: 'JJCET and the Mechanical department in 1994' },
    { no: 5, title: 'Four years', text: '1994 to 1998, semester by semester' },
    { no: 6, title: 'The class', text: 'Every graduate, then and now', href: '/class' },
    { no: 8, title: 'Batch awards', text: 'The titles friends gave, and new ones' },
    { no: 10, title: 'Gallery', text: 'Old and new photos from everyone' },
    { no: 11, title: 'Where are we now', text: 'Cities, careers and a map of the batch' },
    { no: 12, title: 'Signing wall', text: 'Leave a note for the batch' },
    { no: 13, title: 'The 1998 booklet', text: 'Every original page, as printed', href: '/booklet' },
  ];

  async function people(viewer) {
    const rows = await db('members').orderBy('card_no');
    return rows.map((m) => presentMember(m, viewer));
  }

  r.get('/', async (req, res) => {
    const all = await people(req.user);
    const students = all.filter((p) => p.category === 'student');
    const [{ n: pageCount }] = await db('booklet_pages').count({ n: '*' });
    res.render('home', {
      title: 'Home',
      students,
      remembered: students.filter((p) => p.inMemoriam),
      featured: students.find((p) => p.id === config.featuredId) || null,
      classCount: students.length,
      hometowns: new Set(students.map((p) => p.city1998).filter(Boolean)).size,
      pageCount: Number(pageCount),
      chapters: CHAPTERS,
      welcome: req.query.welcome === '1',
    });
  });

  r.get('/class', async (req, res) => {
    const all = await people(req.user);
    res.render('class', {
      title: 'The class',
      view: req.query.view === 'grid' ? 'grid' : 'reel',
      leaders: all.filter((p) => p.category === 'leadership'),
      students: all.filter((p) => p.category === 'student'),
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
      links: await linksFor(db, row.id, req.user),
      prev: i > 0 ? rows[i - 1] : null,
      next: i >= 0 && i < rows.length - 1 ? rows[i + 1] : null,
    });
  });

  // Every graduate's line from the 1998 booklet, filterable by language.
  r.get('/quotes', async (req, res) => {
    const hasTamil = (s) => /[஀-௿]/.test(s || '');
    const all = (await people(req.user)).filter((p) => p.category === 'student' && p.title1998);
    const lang = ['tamil', 'english'].includes(req.query.lang) ? req.query.lang : 'all';
    const quotes = all.filter((p) => lang === 'all' || (lang === 'tamil') === hasTamil(p.title1998));
    res.render('quotes', {
      title: 'Quotes',
      lang,
      quotes,
      counts: { all: all.length, tamil: all.filter((p) => hasTamil(p.title1998)).length, english: all.filter((p) => !hasTamil(p.title1998)).length },
    });
  });

  r.get('/booklet', async (req, res) => {
    const pages = await db('booklet_pages').orderBy('page_no');
    res.render('booklet', { title: 'Original 1998 booklet', pages });
  });

  // Small WebP copies for grids and the home globe. Falls back to the full photo if sharp is missing.
  r.get('/thumb/*key', async (req, res) => {
    const key = [].concat(req.params.key).join('/');
    if (!validKey(key)) return res.status(400).end();
    const buf = await thumbs.thumb(getStorage(), key, thumbs.pickWidth(req.query.w));
    if (!buf) {
      const sent = await getStorage().send(key, res);
      if (!sent) res.status(404).end();
      return;
    }
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=300, must-revalidate' });
    res.send(buf);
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
