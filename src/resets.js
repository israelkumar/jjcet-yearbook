'use strict';
// Forgotten passwords. A request waits for an admin, who creates a one-time link
// and passes it to the person. Only a hash of the link's token is stored.
const crypto = require('node:crypto');
const config = require('./config');

const LINK_HOURS = 24;
const OPEN = ['requested', 'sent'];
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Returns true when this is news for the admin (no request from the last hour).
async function request(db, userId) {
  const open = await db('password_resets').where({ user_id: userId }).whereIn('status', OPEN).orderBy('id', 'desc').first();
  if (open && Date.now() - new Date(open.requested_at) < 60 * 60 * 1000) return false;
  await close(db, userId, 'replaced');
  await db('password_resets').insert({ user_id: userId, status: 'requested', requested_at: new Date() });
  return true;
}

async function createToken(db, id) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db('password_resets').where({ id }).update({
    status: 'sent', token_hash: sha256(token), expires_at: new Date(Date.now() + LINK_HOURS * 60 * 60 * 1000),
  });
  return token;
}

// The request and account behind a link, or null if it is used, old or unknown.
async function find(db, token) {
  const row = await db('password_resets as p').join('users as u', 'u.id', 'p.user_id')
    .where({ 'p.token_hash': sha256(String(token)), 'p.status': 'sent' })
    .first('p.id', 'p.expires_at', 'u.id as user_id', 'u.username', 'u.role', 'u.locked', 'u.member_id');
  return row && !row.locked && row.role !== 'guest' && new Date(row.expires_at) > new Date() ? row : null;
}

async function close(db, userId, status) {
  await db('password_resets').where({ user_id: userId }).whereIn('status', OPEN).update({ status, token_hash: null });
}

const waiting = (db) => db('password_resets as p').join('users as u', 'u.id', 'p.user_id')
  .leftJoin('members as m', 'm.id', 'u.member_id')
  .whereIn('p.status', OPEN).orderBy('p.id')
  .select('p.id', 'p.status', 'p.requested_at', 'u.username', 'u.display_name', 'm.phone');

// The number offered on the forgot page: saved on the Admin page, else ADMIN_WHATSAPP.
async function adminWhatsApp(db) {
  const row = await db('settings').where({ key: 'admin_whatsapp' }).first();
  return (row && row.value) || config.adminWhatsApp;
}

async function setAdminWhatsApp(db, phone) {
  await db('settings').where({ key: 'admin_whatsapp' }).del();
  if (phone) await db('settings').insert({ key: 'admin_whatsapp', value: phone });
}

module.exports = { adminWhatsApp, setAdminWhatsApp, LINK_HOURS, request, createToken, find, close, waiting };
