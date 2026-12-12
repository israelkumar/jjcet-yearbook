'use strict';
const config = require('./config');
const { getDb } = require('./db');
const { migrate } = require('./migrate');
const { createApp } = require('./app');

async function main() {
  const db = getDb();
  await migrate(db);
  const [{ n }] = await db('users').where({ role: 'admin' }).count({ n: '*' });
  if (Number(n) === 0) console.warn('No admin account yet. Run: npm run create-admin -- <username> "<Your Name>"');
  createApp(db).listen(config.port, () => {
    console.log(`Yearbook running on port ${config.port}`);
    require('./thumbs').warm(db, require('./storage').getStorage(), { featuredId: config.featuredId })
      .then((n) => { if (n) console.log(`Prepared ${n} small photos.`); })
      .catch((err) => console.warn('Could not prepare small photos:', err.message));
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
