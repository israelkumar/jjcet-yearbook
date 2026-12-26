'use strict';
// Checks an uploaded picture and turns it into a clean portrait JPEG.
// Rules, in plain words: a real picture, upright, big enough, one clear face in the middle.
let sharp = null;
try { sharp = require('sharp'); } catch { /* optional */ }
const facecheck = require('./facecheck');

const MIN_SIDE = 400;          // pixels on the short side
const MAX_BYTES = 10 * 1024 * 1024;
const FACE_OK = 0.5;           // a face counts when the detector is at least this sure
const OUT_WIDTH = 900;

async function review(buf) {
  if (!sharp) return { ok: false, reason: 'Photo upload is not available on this server right now.', code: 'unavailable' };
  if (!buf || !buf.length) return { ok: false, reason: 'Choose a photo first.', code: 'empty' };
  if (buf.length > MAX_BYTES) return { ok: false, reason: 'That file is too big. Please use a photo under 10 MB.', code: 'big' };

  let meta;
  try {
    meta = await sharp(buf, { failOn: 'error', limitInputPixels: 60e6 }).metadata();
    if (!meta.width || !meta.height) throw new Error('no size');
  } catch {
    return { ok: false, reason: 'We could not read that file. Please upload a JPG, PNG or WebP photo.', code: 'unreadable' };
  }
  const turned = meta.orientation >= 5; // phone photos can be stored sideways
  const W = turned ? meta.height : meta.width;
  const H = turned ? meta.width : meta.height;
  const { data, info } = await sharp(buf, { limitInputPixels: 60e6 }).rotate().flatten({ background: '#ffffff' })
    .resize({ width: 640, height: 640, fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  if (Math.min(W, H) < MIN_SIDE) return { ok: false, reason: `That photo is too small (${W}×${H}). Please use one at least ${MIN_SIDE} pixels on the short side.`, code: 'small' };
  const ratio = H / W;
  if (ratio < 1.0 || ratio > 1.8) return { ok: false, reason: 'Please use an upright (portrait) photo, head and shoulders, like a passport photo. Wide photos are not accepted.', code: 'shape' };

  const faces = await facecheck.detect(data, info.width, info.height);
  let note = 'auto-checked';
  if (faces === null) {
    note = 'face check unavailable';
  } else {
    const real = faces.filter((f) => f.score >= FACE_OK);
    if (real.length === 0) return { ok: false, reason: 'We could not find a clear face. Please use a bright, front-facing, head-and-shoulders photo with nothing covering your face.', code: 'noface' };
    if (real.length > 1) return { ok: false, reason: 'We found more than one face. The photo must show only you.', code: 'many' };
    const [x, y, w, h] = real[0].box;
    const share = h / info.height;
    const centre = (x + w / 2) / info.width;
    if (share < 0.2) return { ok: false, reason: 'Your face is too small in the photo. Move closer or crop to head and shoulders.', code: 'far' };
    if (share > 0.85) return { ok: false, reason: 'Your face fills the whole photo. Please step back a little so your head and shoulders show.', code: 'near' };
    if (centre < 0.25 || centre > 0.75) return { ok: false, reason: 'Please centre your face in the photo.', code: 'off' };
  }

  // Clean copy: upright, no location or camera data, a sensible size.
  const jpeg = await sharp(buf).rotate().resize({ width: OUT_WIDTH, withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  return { ok: true, jpeg, note, width: W, height: H };
}

module.exports = { review, MAX_BYTES };
