'use strict';
// Photo storage. "r2" uses a private Cloudflare R2 bucket and short-lived signed links;
// "local" keeps files on disk for development.
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const mimeFor = (key) => MIME[path.extname(key).toLowerCase()] || 'application/octet-stream';

function validKey(key) {
  return typeof key === 'string' && /^[a-z0-9][a-z0-9/_.-]{0,199}$/i.test(key) && !key.includes('..');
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

function r2Driver() {
  const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const { accountId, accessKeyId, secretAccessKey, bucket } = config.storage.r2;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error('R2 storage needs R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET.');
  }
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
  return {
    name: 'r2',
    async put(key, buffer) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: mimeFor(key) }));
    },
    async exists(key) {
      try { await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); return true; } catch { return false; }
    },
    // Redirects the logged-in browser to a 5-minute signed link.
    async send(key, res) {
      const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 });
      res.set('Cache-Control', 'private, max-age=240');
      res.redirect(302, url);
      return true;
    },
  };
}

let driver;
function getStorage() {
  if (!driver) driver = config.storage.driver === 'r2' ? r2Driver() : localDriver();
  return driver;
}

module.exports = { getStorage, validKey, mimeFor };
