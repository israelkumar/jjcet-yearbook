'use strict';
// Loads the retouched (HD, colourised) portraits and points each profile at them.
// Usage: npm run import-portraits -- <folder>
// <folder> holds files named like the originals (student_01.jpg, leader_01.jpg ...).
// The original 1998 scans stay in storage under portraits/; the new files go under
// portraits-hd/, so the change is easy to undo (run with --revert).
const fs = require('node:fs');
const path = require('node:path');
const { getDb } = require('../src/db');
const { migrate } = require('../src/migrate');
const { getStorage } = require('../src/storage');

(async () => {
  const arg = process.argv[2];
  const db = getDb();
  await migrate(db);

  if (arg === '--revert') {
    const rows = await db('members').where('photo_key', 'like', 'portraits-hd/%');
    for (const r of rows) {
      await db('members').where({ id: r.id }).update({ photo_key: `portraits/${path.basename(r.photo_key)}`, updated_at: new Date() });
    }
    console.log(`Pointed ${rows.length} profiles back at the original scans.`);
    return db.destroy();
  }
  if (!arg) { console.error('Usage: npm run import-portraits -- <folder> | --revert'); process.exit(1); }

  const storage = getStorage();
  const files = fs.readdirSync(arg).filter((f) => /^(student|leader)_\d+\.jpe?g$/i.test(f)).sort();
  let n = 0;
  for (const f of files) {
    const id = f.replace(/\.jpe?g$/i, '');
    const member = await db('members').where({ id }).first();
    if (!member) { console.warn(`No profile ${id}, skipped.`); continue; }
    const key = `portraits-hd/${f}`;
    await storage.put(key, fs.readFileSync(path.join(arg, f)));
    await db('members').where({ id }).update({ photo_key: key, updated_at: new Date() });
    n++;
  }
  console.log(`Loaded ${n} retouched portraits into ${storage.name} storage.`);
  await db.destroy();
})().catch((e) => { console.error(e); process.exit(1); });
