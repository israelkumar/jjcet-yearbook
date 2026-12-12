'use strict';
const fs = require('node:fs');
const path = require('node:path');
const knexFactory = require('knex');
const config = require('./config');

let instance;

function getDb() {
  if (instance) return instance;
  const { db } = config;
  if (db.client === 'postgres') {
    if (!db.url) throw new Error('DB_CLIENT=postgres needs DATABASE_URL.');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(db.url);
    instance = knexFactory({
      client: 'pg',
      // Supabase requires TLS; its pooler certificate is not in Node's default CA list.
      connection: { connectionString: db.url, ssl: local ? false : { rejectUnauthorized: false } },
      pool: { min: 0, max: 5 },
    });
  } else if (db.client === 'mysql') {
    instance = knexFactory({
      client: 'mysql2',
      connection: {
        host: db.host, port: db.port, user: db.user, password: db.password,
        database: db.database, charset: 'utf8mb4',
      },
      pool: { min: 0, max: 5 },
    });
  } else {
    fs.mkdirSync(path.dirname(db.sqliteFile), { recursive: true });
    instance = knexFactory({
      client: 'better-sqlite3',
      connection: { filename: db.sqliteFile },
      useNullAsDefault: true,
    });
  }
  return instance;
}

module.exports = { getDb };
