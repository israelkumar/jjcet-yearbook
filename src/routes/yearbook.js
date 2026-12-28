'use strict';
const express = require('express');
const auth = require('../auth');
const config = require('../config');
const { presentMember } = require('../members');
const { getStorage, validKey } = require('../storage');
const { audit } = require('../audit');
const { linksFor, normalizeUrl, platformFor, canManage, MAX_LINKS } = require('../links');
const thumbs = require('../thumbs');
const memberCache = require('../membercache');
const { CODES, normalizePhone, splitPhone } = require('../phone');
const photoupload = require('../photoupload');
const gallery = require('../gallery');
const wall = require('../wall');
const birthdays = require('../birthdays');

module.exports = function yearbookRoutes(db) {
  const r = express.Router();
  r.use(auth.requireLogin);

  const CHAPTERS = [
    { no: 1, title: 'Cover and dedication', text: 'The title, the crest, and those we remember' },
    { no: 2, title: 'Chairman’s message', text: 'A word to the first batch', href: '/chairman' },
    { no: 3, title: 'Messages', text: 'From our leaders and faculty', href: '/messages' },
    { no: 4, title: 'Our college', text: 'JJCET and the Mechanical department in 1994' },
    { no: 5, title: 'Four years', text: '1994 to 1998, semester by semester' },
    { no: 6, title: 'The class', text: 'Every graduate, then and now', href: '/class' },
    { no: 8, title: 'Batch awards', text: 'The titles friends gave, and new ones' },
    { no: 10, title: 'Gallery', text: 'Old and new photos from everyone', href: '/gallery' },
    { no: 11, title: 'Where are we now', text: 'Cities, careers and a map of the batch' },
    { no: 12, title: 'Signing wall', text: 'Leave a note for the batch', href: '/wall' },
    { no: 13, title: 'The 1998 booklet', text: 'Every original page, as printed', href: '/booklet' },
  ];

  async function people(viewer) {
    const rows = await memberCache.all(db);
    return rows.map((m) => presentMember(m, viewer));
  }

  // The signed-in classmate comes first; everyone else keeps the booklet order.
  const ownFirst = (list, viewer) => [...list].sort((a, b) => (b.id === viewer.memberId) - (a.id === viewer.memberId));

  r.get('/', async (req, res) => {
    const [all, [{ n: pageCount }]] = await Promise.all([people(req.user), db('booklet_pages').count({ n: '*' })]);
    const students = all.filter((p) => p.category === 'student');
    res.render('home', {
      title: 'Home',
      students,
      reelStudents: ownFirst(students, req.user),
      remembered: students.filter((p) => p.inMemoriam),
      featured: students.find((p) => p.id === config.featuredId) || null,
      classCount: students.length,
      hometowns: new Set(students.map((p) => p.city1998).filter(Boolean)).size,
      pageCount: Number(pageCount),
      chapters: CHAPTERS,
      welcome: req.query.welcome === '1',
    });
  });

  // Chapter 02. The words are typed in by an admin; nothing is written on the Chairman's behalf.
  const CHAIRMAN_KEY = 'message_chairman';
  const CHAIRMAN_PHOTO = 'photo_chairman';
  r.get('/chairman', async (req, res) => {
    const chairman = (await people(req.user)).find((p) => p.category === 'leadership' && p.nickname === 'Chairman') || null;
    const saved = await db('settings').where({ key: CHAIRMAN_KEY }).first();
    const page = chairman && await db('members').where({ id: chairman.id }).first('source_page');
    const photo = await db('settings').where({ key: CHAIRMAN_PHOTO }).first();
    res.render('chairman', { title: 'Chairman’s message', photoKey: photo ? photo.value : '', chairman, message: saved ? saved.value : '', bookletPage: page && page.source_page, saved: req.query.saved === '1' });
  });

  // A present-day picture of the Chairman, shown in place of the 1998 portrait until removed.
  const setChairmanPhoto = async (key) => {
    const old = await db('settings').where({ key: CHAIRMAN_PHOTO }).first();
    if (key) await db('settings').insert({ key: CHAIRMAN_PHOTO, value: key }).onConflict('key').merge();
    else await db('settings').where({ key: CHAIRMAN_PHOTO }).del();
    if (old) await getStorage().remove(old.value);
  };

  r.post('/chairman/photo', auth.requireRole('admin'), express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: gallery.MAX_BYTES }), async (req, res) => {
    const out = await gallery.clean(Buffer.isBuffer(req.body) ? req.body : null);
    if (!out.ok) return res.status(out.status).json({ ok: false, message: out.message });
    const key = `messages/chairman-${Date.now().toString(36)}.jpg`;
    await getStorage().put(key, out.jpeg);
    await setChairmanPhoto(key);
    await audit(db, req, 'message_photo', 'chairman');
    res.json({ ok: true, message: 'Photo added.' });
  });

  r.post('/chairman/photo/delete', auth.requireRole('admin'), async (req, res) => {
    await setChairmanPhoto(null);
    await audit(db, req, 'message_photo_removed', 'chairman');
    res.redirect('/chairman?saved=1');
  });

  r.post('/chairman', auth.requireRole('admin'), async (req, res) => {
    const value = String(req.body.message || '').replace(/\r\n/g, '\n').trim().slice(0, 6000);
    await db('settings').insert({ key: CHAIRMAN_KEY, value }).onConflict('key').merge();
    await audit(db, req, 'message_saved', 'chairman');
    res.redirect('/chairman?saved=1');
  });

  r.get('/birthdays', async (req, res) => {
    const now = birthdays.today();
    const asked = Number(req.query.month);
    const month = Number.isInteger(asked) && asked >= 1 && asked <= 12 ? asked : now.month;
    const rows = (await memberCache.all(db)).filter((m) => m.category === 'student');
    const sender = req.user.role === 'guest' ? null : req.user.displayName;
    const list = [];
    for (const row of rows) {
      const b = birthdays.dayMonth(row.dob);
      if (!b) continue;
      const m = presentMember(row, req.user);
      const mine = m.id === req.user.memberId;
      // No wish button for those we remember, for yourself, or for the shared passcode guest.
      let wishUrl = null;
      if (!m.inMemoriam && !mine && sender) {
        // Without a number (or with the button hidden) WhatsApp asks the sender to pick the contact.
        const to = m.whatsappUrl && m.showPhone ? m.whatsappUrl : 'https://wa.me/';
        wishUrl = to + '?text=' + encodeURIComponent(birthdays.wishText(m.name, sender));
      }
      const wait = birthdays.daysUntil(b, now);
      const canWish = !m.inMemoriam && !mine && wall.canWrite(req.user) && wait <= birthdays.WISH_DAYS;
      list.push({ canWish, id: m.id, name: m.name, nickname: m.nickname, thumbUrl: m.thumbUrl, inMemoriam: m.inMemoriam, mine, wishUrl,
        direct: Boolean(wishUrl && !wishUrl.startsWith('https://wa.me/?')), ...b,
        shownDay: birthdays.dateIn(b, now.year).getUTCDate(), wait });
    }
    list.sort((a, b) => a.month - b.month || a.day - b.day || a.name.localeCompare(b.name));
    res.render('birthdays', {
      title: 'Birthdays',
      months: birthdays.MONTHS,
      month,
      year: now.year,
      todayDay: month === now.month ? now.day : 0,
      startsOn: new Date(Date.UTC(now.year, month - 1, 1)).getUTCDay(),
      dayCount: new Date(Date.UTC(now.year, month, 0)).getUTCDate(),
      inMonth: list.filter((p) => p.month === month),
      todays: list.filter((p) => p.wait === 0 && !p.inMemoriam),
      soon: list.filter((p) => p.wait > 0 && p.wait <= 14 && !p.inMemoriam).sort((a, b) => a.wait - b.wait),
      missing: rows.length - list.length,
      wishes: req.user.role === 'guest' ? null : (await wall.notesFor(db, req.user, { occasion: 'birthday', size: 50 })).notes,
      done: wall.MESSAGES[req.query.done] ? req.query.done : null,
      messages: wall.MESSAGES,
      max: wall.MAX_LENGTH,
    });
  });

  r.get('/class', async (req, res) => {
    const all = await people(req.user);
    const students = ownFirst(all.filter((p) => p.category === 'student'), req.user);
    res.render('class', {
      title: 'The class',
      view: req.query.view === 'grid' ? 'grid' : 'reel',
      leaders: all.filter((p) => p.category === 'leadership'),
      students,
      ownShown: students.some((p) => p.id === req.user.memberId),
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
      canManage: canManage(req.user, row.id),
      photo: await photoState(row, req.user),
      nowPhoto: row.category === 'student' && !config.inMemoriam.includes(row.id) ? await nowPhotoState(row, req.user) : null,
      phoneParts: canManage(req.user, row.id) ? splitPhone(row.phone) : null,
      countryCodes: CODES,
      phoneMsg: ['saved', 'bad'].includes(req.query.phone) ? req.query.phone : null,
      welcome: req.query.welcome === '1' && req.user && req.user.memberId === row.id,
      linkMsg: ['added', 'removed', 'confirmed', 'unsupported', 'duplicate', 'full'].includes(req.query.links) ? req.query.links : null,
      notes: (await wall.notesFor(db, req.user, { to: row.id, size: 100 })).notes,
      canWrite: wall.canWrite(req.user),
      noteMax: wall.MAX_LENGTH,
      wallMsg: wall.MESSAGES[req.query.wall] || null,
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

  // What the person (or an admin) should see about an uploaded photo.
  async function photoState(row, viewer) {
    if (!canManage(viewer, row.id)) return null;
    const last = await db('photo_uploads').where({ member_id: row.id, kind: 'portrait' }).orderBy('id', 'desc').first();
    return {
      pending: last && last.status === 'pending' ? last : null,
      rejected: last && last.status === 'rejected' ? last : null,
      mine: Boolean(row.photo_key && row.photo_key.startsWith('portraits-user/')),
      choice: presentMember(row, viewer).photoChoice,
    };
  }

  async function nowPhotoState(row, viewer) {
    if (!canManage(viewer, row.id)) return null;
    const last = await db('photo_uploads').where({ member_id: row.id, kind: 'now' }).orderBy('id', 'desc').first();
    return {
      pending: last && last.status === 'pending' ? last : null,
      rejected: last && last.status === 'rejected' ? last : null,
      has: Boolean(row.now_photo_key),
    };
  }

  // "How I look now": any clear recent photo, so no face or shape rules; an admin approves it.
  r.post('/class/:id/now-photo', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: gallery.MAX_BYTES }), async (req, res) => {
    const no = (status, message) => res.status(status).json({ ok: false, message });
    const row = await db('members').where({ id: req.params.id, category: 'student' }).first();
    if (!row || config.inMemoriam.includes(row.id)) return no(404, 'No classmate with that link.');
    if (!canManage(req.user, row.id)) return no(403, 'You can only change your own photo.');
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ n }] = await db('photo_uploads').where({ member_id: row.id, kind: 'now' }).where('created_at', '>', since).count({ n: '*' });
    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && Number(n) >= 8) return no(429, 'Too many tries today. Please try again tomorrow.');
    const out = await gallery.clean(Buffer.isBuffer(req.body) ? req.body : null);
    if (!out.ok) return no(out.status, out.message);
    const name = `${row.id}-now-${Date.now().toString(36)}.jpg`;
    const key = isAdmin ? `portraits-now/${name}` : `uploads-pending/${name}`;
    await getStorage().put(key, out.jpeg);
    await dropWaiting(row.id);
    await db('photo_uploads').insert({
      member_id: row.id, kind: 'now', key, previous_key: row.now_photo_key, checks: 'current photo', uploaded_by: req.user.username,
      status: isAdmin ? 'approved' : 'pending', reviewed_by: isAdmin ? req.user.username : null, reviewed_at: isAdmin ? new Date() : null,
    });
    if (isAdmin) {
      await db('members').where({ id: row.id }).update({ now_photo_key: key, updated_at: new Date() });
      if (row.now_photo_key) await getStorage().remove(row.now_photo_key);
      memberCache.clear();
    }
    await audit(db, req, isAdmin ? 'now_photo_set' : 'now_photo_uploaded', row.id);
    res.json({ ok: true, approved: isAdmin, message: isAdmin ? 'Current photo added.' : 'Thank you. Your photo is waiting for an admin to approve it.' });
  });

  // A newer upload (or removal) replaces whatever is still waiting; the file goes too.
  async function dropWaiting(memberId) {
    const waiting = await db('photo_uploads').where({ member_id: memberId, kind: 'now', status: 'pending' });
    for (const up of waiting) await getStorage().remove(up.key);
    if (waiting.length) await db('photo_uploads').whereIn('id', waiting.map((u) => u.id)).update({ status: 'rejected', note: null, updated_at: new Date() });
  }

  r.post('/class/:id/now-photo/delete', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    await dropWaiting(row.id);
    if (row.now_photo_key) {
      await db('members').where({ id: row.id }).update({ now_photo_key: null, updated_at: new Date() });
      await getStorage().remove(row.now_photo_key);
      memberCache.clear();
    }
    await audit(db, req, 'now_photo_removed', row.id);
    res.redirect(`/class/${row.id}#now-photo`);
  });

  // Choose which picture shows: the original or the AI-retouched one.
  r.post('/class/:id/photo-style', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    const style = req.body.style === 'ai' ? 'ai' : 'original';
    if (style === 'ai' && !row.photo_ai_key) return res.redirect(`/class/${row.id}#photo`);
    await db('members').where({ id: row.id }).update({ photo_style: style, updated_at: new Date() });
    memberCache.clear();
    await audit(db, req, 'photo_style', row.id, { style });
    res.redirect(`/class/${row.id}#photo`);
  });

  // Upload a portrait. The browser sends the picture itself as the request body.
  r.post('/class/:id/photo', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: photoupload.MAX_BYTES }), async (req, res) => {
    const row = await db('members').where({ id: req.params.id, category: 'student' }).first();
    if (!row) return res.status(404).json({ ok: false, message: 'No classmate with that link.' });
    if (!canManage(req.user, row.id)) return res.status(403).json({ ok: false, message: 'You can only change your own photo.' });
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ n }] = await db('photo_uploads').where({ member_id: row.id, kind: 'portrait' }).where('created_at', '>', since).count({ n: '*' });
    if (Number(n) >= 8) return res.status(429).json({ ok: false, message: 'Too many tries today. Please try again tomorrow.' });
    const out = await photoupload.review(Buffer.isBuffer(req.body) ? req.body : null);
    if (!out.ok) {
      await audit(db, req, 'photo_refused', row.id, { code: out.code });
      return res.status(422).json({ ok: false, message: out.reason });
    }
    const isAdmin = req.user.role === 'admin';
    const stamp = Date.now().toString(36);
    const key = isAdmin ? `portraits-user/${row.id}-${stamp}.jpg` : `uploads-pending/${row.id}-${stamp}.jpg`;
    await getStorage().put(key, out.jpeg);
    await db('photo_uploads').where({ member_id: row.id, kind: 'portrait', status: 'pending' }).update({ status: 'rejected', note: 'Replaced by a newer upload', updated_at: new Date() });
    await db('photo_uploads').insert({
      member_id: row.id, key, previous_key: row.photo_key, checks: out.note, uploaded_by: req.user.username,
      status: isAdmin ? 'approved' : 'pending', reviewed_by: isAdmin ? req.user.username : null, reviewed_at: isAdmin ? new Date() : null,
    });
    if (isAdmin) { await db('members').where({ id: row.id }).update({ photo_key: key, photo_ai_key: null, photo_style: 'original', updated_at: new Date() }); memberCache.clear(); }
    await audit(db, req, isAdmin ? 'photo_set' : 'photo_uploaded', row.id, { checks: out.note });
    res.json({ ok: true, approved: isAdmin, message: isAdmin ? 'Photo updated.' : 'Thank you. Your photo is waiting for an admin to approve it.' });
  });

  // Add or remove a social link: the classmate themselves, or an admin.
  async function manageTarget(req, res) {
    const row = await db('members').where({ id: req.params.id, category: 'student' }).first();
    if (!row) { res.status(404).render('error', { title: 'Not found', message: 'No classmate with that link.' }); return null; }
    if (!canManage(req.user, row.id)) { res.status(403).render('error', { title: 'Not allowed', message: 'You can only change your own links.' }); return null; }
    return row;
  }
  const back = (row, msg) => `/class/${row.id}?links=${msg}#links`;

  r.post('/class/:id/links', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    const url = normalizeUrl(req.body.url);
    if (!url) return res.redirect(back(row, 'unsupported'));
    const existing = await db('profile_links').where({ member_id: row.id });
    if (existing.some((l) => l.url === url)) {
      const dup = existing.find((l) => l.url === url);
      if (dup.status === 'confirmed') return res.redirect(back(row, 'duplicate'));
      await db('profile_links').where({ id: dup.id }).update({ status: 'confirmed', reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
    } else {
      if (existing.filter((l) => l.status !== 'rejected').length >= MAX_LINKS) return res.redirect(back(row, 'full'));
      await db('profile_links').insert({ member_id: row.id, platform: platformFor(url), url, status: 'confirmed', source: 'manual', reviewed_by: req.user.username, reviewed_at: new Date() });
    }
    await audit(db, req, 'link_added', row.id, { url });
    res.redirect(back(row, 'added'));
  });

  // The classmate (or an admin) sets or clears the WhatsApp number.
  r.post('/class/:id/phone', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    const raw = String(req.body.phone || '').trim();
    const phone = raw ? normalizePhone(raw, req.body.cc || '91') : null;
    if (raw && !phone) return res.redirect(`/class/${row.id}?phone=bad#whatsapp`);
    await db('members').where({ id: row.id }).update({ phone, show_phone: true, updated_at: new Date() });
    memberCache.clear();
    await audit(db, req, phone ? 'phone_saved' : 'phone_removed', row.id);
    res.redirect(`/class/${row.id}?phone=saved#whatsapp`);
  });

  // The classmate (or an admin) can hide their WhatsApp button from others.
  r.post('/class/:id/whatsapp', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    const show = req.body.show === '1';
    await db('members').where({ id: row.id }).update({ show_phone: show, updated_at: new Date() });
    memberCache.clear();
    await audit(db, req, show ? 'whatsapp_shown' : 'whatsapp_hidden', row.id);
    res.redirect(`/class/${row.id}#whatsapp`);
  });

  r.post('/class/:id/links/:linkId/confirm', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    const link = await db('profile_links').where({ id: req.params.linkId, member_id: row.id }).first();
    if (link && link.status !== 'rejected') {
      await db('profile_links').where({ id: link.id }).update({ status: 'confirmed', reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
      await audit(db, req, 'link_confirmed', row.id, { url: link.url });
    }
    res.redirect(back(row, 'confirmed'));
  });

  r.post('/class/:id/links/:linkId/delete', async (req, res) => {
    const row = await manageTarget(req, res);
    if (!row) return;
    const link = await db('profile_links').where({ id: req.params.linkId, member_id: row.id }).first();
    if (!link) return res.redirect(back(row, 'removed'));
    // Links we added by hand are deleted; links the search found are hidden so they do not come back.
    if (link.source === 'manual') await db('profile_links').where({ id: link.id }).del();
    else await db('profile_links').where({ id: link.id }).update({ status: 'rejected', reviewed_by: req.user.username, reviewed_at: new Date(), updated_at: new Date() });
    await audit(db, req, 'link_removed', row.id, { url: link.url });
    res.redirect(back(row, 'removed'));
  });

  r.get('/booklet', async (req, res) => {
    const pages = await db('booklet_pages').orderBy('page_no');
    res.render('booklet', { title: 'Original 1998 booklet', pages });
  });

  // Pictures that are not approved yet can only be opened by an admin or the person they belong to.
  async function mayView(user, key) {
    const low = key.toLowerCase();
    if (low.startsWith(gallery.PREFIX)) return gallery.canSee(user, await db('gallery_photos').where({ key }).first());
    if (low.startsWith('portraits-now/')) return user.role !== 'guest';
    if (!low.startsWith('uploads-pending/')) return true;
    if (user.role === 'admin') return true;
    const own = user.memberId && key.startsWith('uploads-pending/' + user.memberId + '-');
    return Boolean(own);
  }

  // Small WebP copies for grids and the home globe. Falls back to the full photo if sharp is missing.
  r.get('/thumb/*key', async (req, res) => {
    const key = [].concat(req.params.key).join('/');
    if (!validKey(key)) return res.status(400).end();
    if (!(await mayView(req.user, key))) return res.status(404).end();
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
    if (!(await mayView(req.user, key))) return res.status(404).end();
    const sent = await getStorage().send(key, res);
    if (!sent) res.status(404).end();
  });

  return r;
};
