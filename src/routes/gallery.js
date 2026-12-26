'use strict';
const crypto = require('node:crypto');
const express = require('express');
const auth = require('../auth');
const gallery = require('../gallery');
const { getStorage } = require('../storage');
const { audit } = require('../audit');

const PAGE = 60;
const text = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max) || null;

module.exports = function galleryRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin);

  r.get('/gallery', async (req, res) => {
    const choices = gallery.yearList();
    const years = { ...choices, ...gallery.OLD_YEARS };
    const year = Object.hasOwn(years, req.query.year) ? req.query.year : null;
    const category = Object.hasOwn(gallery.CATEGORIES, req.query.category) ? req.query.category : null;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const approved = () => {
      const q = db('gallery_photos').where({ status: 'approved' });
      if (year) q.where({ year });
      if (category) q.where({ category });
      if (req.user.role === 'guest') q.whereNot({ category: 'families' });
      return q;
    };
    const [{ n }] = await approved().count({ n: '*' });
    const photos = await approved().orderBy('id', 'desc').limit(PAGE).offset((page - 1) * PAGE);
    const waiting = gallery.canUpload(req.user)
      ? await db('gallery_photos').where({ uploader_id: req.user.id }).whereNot({ status: 'approved' }).orderBy('id', 'desc').limit(PAGE)
      : [];
    const categories = Object.entries(gallery.CATEGORIES)
      .filter(([k]) => !(req.user.role === 'guest' && gallery.hiddenFromGuest(k)));
    const link = (next) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries({ year, category, ...next })) if (v) q.set(k, v);
      return q.size ? `/gallery?${q}` : '/gallery';
    };
    // Thirty years of filter buttons would bury the page: college years always, others once they have a photo.
    const used = db('gallery_photos').where({ status: 'approved' }).distinct('year');
    if (req.user.role === 'guest') used.whereNot({ category: 'families' });
    const have = new Set((await used).map((p) => p.year));
    const filterYears = Object.entries(years).filter(([k]) => /^y\d$/.test(k) || have.has(k) || k === year);
    res.render('gallery', {
      title: 'Gallery', photos, waiting, total: Number(n), page, pages: Math.max(1, Math.ceil(Number(n) / PAGE)),
      year, category, years, choices, filterYears, categories, labels: gallery.CATEGORIES, link,
      canUpload: gallery.canUpload(req.user), batch: gallery.BATCH,
    });
  });

  // One photo per request: the picture is the body, its details are in the address.
  r.post('/gallery/photos', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: gallery.MAX_BYTES }), async (req, res) => {
    const no = (status, message) => res.status(status).json({ ok: false, message });
    if (!gallery.canUpload(req.user)) return no(403, 'Sign in with your own account to add photos.');
    const { year, category } = req.query;
    if (!Object.hasOwn(gallery.yearList(), year) || !Object.hasOwn(gallery.CATEGORIES, category)) return no(422, 'Choose a year and a category.');
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ n }] = await db('gallery_photos').where({ uploader_id: req.user.id }).where('created_at', '>', since).count({ n: '*' });
    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && Number(n) >= gallery.PER_DAY) return no(429, 'That is a lot of photos for one day. Please add the rest tomorrow.');
    const out = await gallery.clean(Buffer.isBuffer(req.body) ? req.body : null);
    if (!out.ok) return no(out.status, out.message);
    const key = `${gallery.PREFIX}${Date.now().toString(36)}-${crypto.randomBytes(8).toString('hex')}.jpg`;
    await getStorage().put(key, out.jpeg);
    const now = new Date();
    await db('gallery_photos').insert({
      key, year, category, caption: text(req.query.caption, 200), place: text(req.query.place, 80),
      uploader_id: req.user.id, uploaded_by: req.user.displayName,
      status: isAdmin ? 'approved' : 'pending', reviewed_by: isAdmin ? req.user.username : null, reviewed_at: isAdmin ? now : null,
      created_at: now, updated_at: now,
    });
    await audit(db, req, 'gallery_uploaded', key, { year, category });
    res.json({ ok: true, approved: isAdmin, message: isAdmin ? 'Added to the gallery.' : 'Waiting for approval.' });
  });

  // The uploader or an admin takes a photo down for good.
  r.post('/gallery/photos/:id/delete', async (req, res) => {
    const row = await db('gallery_photos').where({ id: Number(req.params.id) || 0 }).first();
    if (!row) return res.redirect('/gallery');
    if (req.user.role !== 'admin' && !(gallery.canUpload(req.user) && row.uploader_id === req.user.id)) {
      return res.status(403).render('error', { title: 'Not allowed', message: 'You can only remove your own photos.' });
    }
    await getStorage().remove(row.key);
    await db('gallery_photos').where({ id: row.id }).del();
    await audit(db, req, 'gallery_deleted', row.key);
    res.redirect('/gallery');
  });

  return r;
};
