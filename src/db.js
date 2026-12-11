'use strict';
const fs = require('node:fs');
const path = require('node:path');
const knexFactory = require('knex');
const config = require('./config');

let instance;

function getDb() {
  if (instance) return instance;
  const { db } = config;
  if (db.client === 'mysql') {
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
