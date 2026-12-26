'use strict';
// Finds faces in a photo so we can ask for a solo, passport-style portrait.
// Uses the small BlazeFace model through Human (WebAssembly, no native code).
// Everything here is optional: if the libraries are missing, detect() returns null
// and the upload goes to an admin to look at instead.
const fs = require('node:fs');
const path = require('node:path');

let human = null;
let loading = null;
let override = null; // tests

// Node's built-in fetch cannot read file:// URLs, which the model loader uses.
function allowFileFetch() {
  if (global.fetch && global.fetch.__files) return;
  const real = global.fetch;
  const wrapped = async (url, opts) => {
    const s = String(url);
    if (!s.startsWith('file://')) return real(url, opts);
    const buf = await fs.promises.readFile(s.slice(7));
    return new Response(buf, { status: 200, headers: { 'content-type': s.endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
  };
  wrapped.__files = true;
  global.fetch = wrapped;
}

async function load() {
  allowFileFetch();
  // The package's exports map hides this build, so load it by file path.
  const Human = require(path.join(__dirname, '..', 'node_modules', '@vladmandic', 'human', 'dist', 'human.node-wasm.js')).default;
  const wasmDir = path.join(path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm/package.json')), 'dist') + path.sep;
  const off = { enabled: false };
  const h = new Human({
    backend: 'wasm', wasmPath: wasmDir,
    modelBasePath: 'file://' + path.join(__dirname, 'models').split(path.sep).join('/') + '/',
    debug: false,
    face: { enabled: true, detector: { enabled: true, rotation: false, maxDetected: 6, minConfidence: 0.3 }, mesh: off, iris: off, description: off, emotion: off, antispoof: off, liveness: off },
    body: off, hand: off, object: off, gesture: off, segmentation: off, filter: off,
  });
  await h.load();
  return h;
}

async function ready() {
  if (human) return human;
  if (!loading) loading = load().then((h) => { human = h; return h; }).catch(() => { loading = null; return null; });
  return loading;
}

// rgb: raw 8-bit RGB pixels, width x height. Returns [{ score, box:[x,y,w,h] }] or null when unavailable.
async function detect(rgb, width, height) {
  if (override) return override(rgb, width, height);
  let h;
  try { h = await ready(); } catch { return null; }
  if (!h) return null;
  const tensor = h.tf.tensor3d(new Uint8Array(rgb), [height, width, 3], 'int32');
  try {
    const out = await h.detect(tensor);
    return out.face.map((f) => ({ score: f.score, box: f.box }));
  } catch {
    return null;
  } finally {
    tensor.dispose();
  }
}

const available = async () => override ? true : Boolean(await ready().catch(() => null));
const setDetector = (fn) => { override = fn; };

module.exports = { detect, available, setDetector };
