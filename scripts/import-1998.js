'use strict';
// Imports the 1998 booklet: profiles, portraits and page scans.
// Usage: npm run import-1998 -- <folder>
// <folder> must contain data/members.json, assets/portraits/*.jpg and assets/pages/*.jpg
// (the layout of the earlier Antigravity project). Safe to run again: it updates in place.
const fs = require('node:fs');
const path = require('node:path');
const { getDb } = require('../src/db');
const { migrate } = require('../src/migrate');
const { getStorage } = require('../src/storage');

(async () => {
  const src = process.argv[2];
  if (!src) { console.error('Usage: npm run import-1998 -- <folder>'); process.exit(1); }
  const data = JSON.parse(fs.readFileSync(path.join(src, 'data', 'members.json'), 'utf8'));
  const db = getDb();
  await migrate(db);
  const storage = getStorage();

  const upload = async (dir, prefix, file) => {
    const key = `${prefix}/${file}`;
    if (!(await storage.exists(key))) await storage.put(key, fs.readFileSync(path.join(src, 'assets', dir, file)));
    return key;
  };

  let members = 0;
  for (const m of data.members) {
    const row = {
      id: m.id,
      card_no: m.cardNo,
      category: m.category,
      name: m.name,
      nickname: m.nickname || null,
      dob: m.dob || null,
      guardian: m.category === 'student' ? m.guardian || null : null,
      address_1998: m.category === 'student' ? m.address || null : null,
      city_1998: m.city || null,
      title_1998: m.category === 'student' ? m.quote || null : null,
      photo_key: m.photo ? await upload('portraits', 'portraits', m.photo) : null,
      source_page: m.sourcePage || null,
    };
    const exists = await db('members').where({ id: row.id }).first();
    if (exists) await db('members').where({ id: row.id }).update({ ...row, updated_at: new Date() });
    else await db('members').insert(row);
    members++;
  }

  const pageFiles = fs.readdirSync(path.join(src, 'assets', 'pages')).filter((f) => /^page_\d+\.jpe?g$/i.test(f)).sort();
  for (const f of pageFiles) {
    const pageNo = Number(f.match(/\d+/)[0]);
    const key = await upload('pages', 'pages', f);
    const exists = await db('booklet_pages').where({ page_no: pageNo }).first();
    if (exists) await db('booklet_pages').where({ page_no: pageNo }).update({ image_key: key });
    else await db('booklet_pages').insert({ page_no: pageNo, image_key: key });
  }

  const extras = { cover_key: 'campus_hero.jpg', campus_key: 'campus.jpg', emblem_key: 'emblem.jpg' };
  for (const [k, file] of Object.entries(extras)) {
    if (!fs.existsSync(path.join(src, 'assets', 'pages', file))) continue;
    const value = await upload('pages', 'pages', file);
    const exists = await db('settings').where({ key: k }).first();
    if (exists) await db('settings').where({ key: k }).update({ value });
    else await db('settings').insert({ key: k, value });
  }

  console.log(`Imported ${members} profiles and ${pageFiles.length} booklet pages into ${storage.name} storage.`);
  await db.destroy();
})().catch((e) => { console.error(e); process.exit(1); });
