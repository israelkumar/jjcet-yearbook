'use strict';
// Chapter 10, the gallery: the years and categories, who may do what, and the picture clean-up.
const { today } = require('./birthdays');
let sharp = null;
try { sharp = require('sharp'); } catch { /* optional */ }

const COLLEGE_YEARS = {
  y1: '1994–95 · First year',
  y2: '1995–96 · Second year',
  y3: '1996–97 · Third year',
  y4: '1997–98 · Final year',
};
// The college years, then every calendar year from 1998 to now (India time), then "Not sure".
// Keys start with a letter so the list keeps this order.
function yearList(now = today().year) {
  const list = { ...COLLEGE_YEARS };
  for (let y = 1998; y <= now; y++) list['c' + y] = String(y);
  list.unsure = 'Not sure';
  return list;
}
// Photos added before single years were offered. Still shown, no longer offered.
const OLD_YEARS = { after: 'After 1998' };
const CATEGORIES = {
  classroom: 'Classroom and labs',
  hostel: 'Hostel and friends',
  tours: 'Tours and industrial visits',
  sports: 'Sports',
  cultural: 'Cultural events and college day',
  farewell: 'Farewell',
  reunions: 'Reunions',
  families: 'Families and life now',
};
const PREFIX = 'gallery/';
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 1600;
const MIN_SIDE = 200;      // old prints scanned small are still welcome
const BATCH = 10;          // photos in one go
const PER_DAY = 100;       // per person

const canUpload = (user) => user.role !== 'guest';
// The guest account is shared by everyone who knows the passcode, so it does not see family photos.
const hiddenFromGuest = (category) => category === 'families';

// May this person open the picture? Approved: any signed-in person. Otherwise only its uploader and admins.
function canSee(user, row) {
  if (!row) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'guest' && hiddenFromGuest(row.category)) return false;
  return row.status === 'approved' || row.uploader_id === user.id;
}

// A clean copy: upright, a sensible size, no location or camera data.
async function clean(buf) {
  if (!sharp) return { ok: false, status: 503, message: 'Photo upload is not available on this server right now.' };
  const bad = (message) => ({ ok: false, status: 422, message });
  if (!buf || !buf.length) return bad('Choose a photo first.');
  try {
    const meta = await sharp(buf, { failOn: 'error', limitInputPixels: 60e6 }).metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) return bad('Please use a JPG, PNG or WebP photo.');
    if (Math.min(meta.width, meta.height) < MIN_SIDE) return bad(`That photo is too small. It needs at least ${MIN_SIDE} pixels on the short side.`);
    const jpeg = await sharp(buf, { limitInputPixels: 60e6 }).rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    return { ok: true, jpeg };
  } catch {
    return bad('We could not read that file. Please use a JPG, PNG or WebP photo.');
  }
}

module.exports = { yearList, OLD_YEARS, CATEGORIES, PREFIX, MAX_BYTES, BATCH, PER_DAY, canUpload, hiddenFromGuest, canSee, clean };
