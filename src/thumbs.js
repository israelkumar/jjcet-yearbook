'use strict';
// Small WebP copies of photos, made on first request and kept in memory.
// The portraits are about 240 KB each; the home globe shows 44 of them at once.
// sharp is an optional dependency: without it, callers fall back to the full photo.
let sharp = null;
try { sharp = require('sharp'); } catch { /* optional */ }

const WIDTHS = [160, 320, 480];
const cache = new Map();      // "320:portraits-hd/student_01.jpg" -> Buffer
const inflight = new Map();   // same key -> Promise<Buffer|null>
const MAX_ENTRIES = 600;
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
  if (cache.has(id)) return cache.get(id);
  if (inflight.has(id)) return inflight.get(id);
  const job = (async () => {
    await slot();
    try {
      const src = await storage.read(key);
      if (!src) return null;
      const out = await sharp(src).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
      cache.set(id, out);
      return out;
    } catch { return null; } finally { release(); inflight.delete(id); }
  })();
  inflight.set(id, job);
  return job;
}

// Makes the 320px copies of every portrait in the background at start-up, so the first visitor
// to the home page does not wait for the photos to be fetched from the bucket and resized.
async function warm(db, storage, extra = {}) {
  if (!sharp) return 0;
  const rows = await db('members').whereNotNull('photo_key').select('id', 'photo_key');
  let done = 0;
  await Promise.all(rows.map(async (r) => {
    const widths = r.id === extra.featuredId ? [320, 480] : [320];
    for (const w of widths) if (await thumb(storage, r.photo_key, w)) done++;
  }));
  return done;
}

module.exports = { thumb, pickWidth, available, warm };
