'use strict';
// Photo storage. "s3" uses a private S3-compatible bucket (Supabase Storage or Cloudflare R2) and short-lived signed links;
// "local" keeps files on disk for development.
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const mimeFor = (key) => MIME[path.extname(key).toLowerCase()] || 'application/octet-stream';

function validKey(key) {
  return typeof key === 'string' && /^[a-z0-9][a-z0-9/_.-]{0,199}$/i.test(key) && !key.includes('..')
    && !/\.(\/|$)|\/\//.test(key);
}

function localDriver() {
  const dir = config.storage.localDir;
  const full = (key) => path.join(dir, key);
  return {
    name: 'local',
    async put(key, buffer) {
      fs.mkdirSync(path.dirname(full(key)), { recursive: true });
      await fs.promises.writeFile(full(key), buffer);
    },
    async exists(key) { return fs.existsSync(full(key)); },
    async remove(key) { await fs.promises.rm(full(key), { force: true }); },
    // The whole file as a Buffer, or null when it is missing.
    async read(key) {
      try { return await fs.promises.readFile(full(key)); } catch { return null; }
    },
    // A value that changes when the file is replaced (null if missing).
    async stat(key) {
      try { const st = await fs.promises.stat(full(key)); return `${st.mtimeMs}:${st.size}`; } catch { return null; }
    },
    // Streams the file to the response.
    async send(key, res) {
      const file = full(key);
      if (!fs.existsSync(file)) return false;
      res.set('Content-Type', mimeFor(key));
      res.set('Cache-Control', 'private, max-age=3600');
      fs.createReadStream(file).pipe(res);
      return true;
    },
  };
}

function s3Driver() {
  const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const { endpoint, region, accessKeyId, secretAccessKey, bucket } = config.storage.s3;
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error('S3 storage needs S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and S3_BUCKET.');
  }
  const client = new S3Client({
    endpoint, region, forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  return {
    name: 's3',
    async put(key, buffer) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: mimeFor(key) }));
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async exists(key) {
      try { await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); return true; } catch { return false; }
    },
    async stat(key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return String(out.ETag || out.LastModified || '');
      } catch { return null; }
    },
    async read(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await out.Body.transformToByteArray());
      } catch { return null; }
    },
    // Redirects the signed-in browser to a 5-minute signed link.
    async send(key, res) {
      const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 });
      res.set('Cache-Control', 'private, max-age=240');
      res.redirect(302, url);
      return true;
    },
  };
}

// Origin that signed photo links point to, for the Content Security Policy.
function mediaOrigin() {
  if (config.storage.driver === 'local' || !config.storage.s3.endpoint) return null;
  try { return new URL(config.storage.s3.endpoint).origin; } catch { return null; }
}

let driver;
function getStorage() {
  if (!driver) driver = ['s3', 'r2', 'supabase'].includes(config.storage.driver) ? s3Driver() : localDriver();
  return driver;
}

module.exports = { getStorage, validKey, mimeFor, mediaOrigin };
