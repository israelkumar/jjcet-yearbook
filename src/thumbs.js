'use strict';
// Small WebP copies of photos, made on first request and kept in memory.
// The portraits are about 240 KB each; the home globe shows 44 of them at once.
// sharp is an optional dependency: without it, callers fall back to the full photo.
let sharp = null;
try { sharp = require('sharp'); } catch { /* optional */ }

const WIDTHS = [160, 320, 480, 720];
const cache = new Map();      // "320:portraits-hd/student_01.jpg" -> { buf, tag, checked }
const inflight = new Map();   // same key -> Promise<Buffer|null>
const MAX_ENTRIES = 600;
// How long a small copy is trusted before the bucket is asked whether the original changed.
// Replace a photo in the bucket under the same name and it shows up within this time, no restart.
const RECHECK_MS = Number(process.env.THUMB_RECHECK_MS === undefined ? 300000 : process.env.THUMB_RECHECK_MS);
let active = 0;
const waiting = [];

function slot() {
  if (active < 3) { active++; return Promise.resolve(); }
  return new Promise((resolve) => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else active--;
}

const available = () => Boolean(sharp);
const pickWidth = (w) => (WIDTHS.includes(Number(w)) ? Number(w) : 320);

async function thumb(storage, key, width) {
  if (!sharp) return null;
  const id = width + ':' + key;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.checked < RECHECK_MS) return hit.buf;
  if (inflight.has(id)) return inflight.get(id);
  const job = (async () => {
    await slot();
    try {
      const tag = storage.stat ? await storage.stat(key) : null;
      if (hit && tag && tag === hit.tag) { hit.checked = Date.now(); return hit.buf; } // unchanged
      const src = await storage.read(key);
      if (!src) { cache.delete(id); return null; }
      const out = await sharp(src).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      if (cache.size >= MAX_ENTRIES && !cache.has(id)) cache.delete(cache.keys().next().value);
      cache.set(id, { buf: out, tag, checked: Date.now() });
      return out;
    } catch { return hit ? hit.buf : null; } finally { release(); inflight.delete(id); }
  })();
  inflight.set(id, job);
  return job;
}

// Makes the 320px copies of every portrait in the background at start-up, so the first visitor
// to the home page does not wait for the photos to be fetched from the bucket and resized.
async function warm(db, storage, extra = {}) {
  if (!sharp) return 0;
  const rows = await db('members').whereNotNull('photo_key').orderBy('card_no').select('id', 'photo_key');
  let done = 0;
  await Promise.all(rows.map(async (r, i) => {
    const widths = [320];
    if (r.id === extra.featuredId) widths.push(480);
    if (i < 4) widths.push(720); // the first carousel photos
    for (const w of widths) if (await thumb(storage, r.photo_key, w)) done++;
  }));
  return done;
}

module.exports = { thumb, pickWidth, available, warm };
