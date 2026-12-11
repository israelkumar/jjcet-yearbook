'use strict';
const { getDb } = require('../src/db');
const { migrate } = require('../src/migrate');
(async () => { const db = getDb(); await migrate(db); console.log('Database is up to date.'); await db.destroy(); })()
  .catch((e) => { console.error(e); process.exit(1); });
