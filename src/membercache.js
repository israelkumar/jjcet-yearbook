'use strict';
// The member list changes rarely and every home, class and quotes view reads all of it.
// Keep it for a few seconds; anything that edits members calls clear().
const TTL_MS = Number(process.env.MEMBER_CACHE_MS || 10000);
let rows = null, at = 0, pending = null;

async function all(db) {
  if (rows && Date.now() - at < TTL_MS) return rows;
  if (!pending) {
    pending = db('members').orderBy('card_no').then((r) => { rows = r; at = Date.now(); return r; }).finally(() => { pending = null; });
  }
  return pending;
}
function clear() { rows = null; at = 0; }

module.exports = { all, clear };
