'use strict';
// Usage: npm run create-admin -- <username> "<Display Name>"
// Creates the first admin (or resets an existing admin's password) and prints a temporary password.
const { getDb } = require('../src/db');
const { migrate } = require('../src/migrate');
const auth = require('../src/auth');
const { USERNAME_RE } = require('../src/usernames');

(async () => {
  const [username, displayName] = process.argv.slice(2);
  if (!username || !USERNAME_RE.test(username) || !displayName) {
    console.error('Usage: npm run create-admin -- <username> "<Display Name>"');
    process.exit(1);
  }
  const db = getDb();
  await migrate(db);
  const password = auth.tempPassword();
  const hash = await auth.hashPassword(password);
  const existing = await db('users').where({ username }).first();
  if (existing) {
    await db('users').where({ id: existing.id }).update({ role: 'admin', password_hash: hash, must_change_password: true, locked: false });
    await auth.destroyUserSessions(db, existing.id);
  } else {
    await db('users').insert({ username, display_name: displayName, role: 'admin', password_hash: hash, must_change_password: true });
  }
  await db('audit_log').insert({ username: 'cli', action: existing ? 'admin_reset_cli' : 'admin_created_cli', target: username });
  console.log(`\nAdmin "${username}" is ready.\nTemporary password: ${password}\nYou will be asked to choose a new one at first sign-in.\n`);
  await db.destroy();
})().catch((e) => { console.error(e); process.exit(1); });
