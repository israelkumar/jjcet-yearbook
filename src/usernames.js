'use strict';
// Indian names in the booklet put initials first: "S. Arun Kumar", "K.A. Edward William".
// Username = given name(s) joined, then a dot and the initials: "arunkumar.s", "edwardwilliam.ka".
function suggestUsername(fullName) {
  const cleaned = String(fullName || '')
    .replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const tokens = cleaned.split(/[\s.]+/).filter(Boolean);
  const initials = [];
  const names = [];
  for (const t of tokens) {
    if (t.length === 1 && /[a-z]/i.test(t)) initials.push(t.toLowerCase());
    else names.push(t.toLowerCase().replace(/[^a-z0-9]/g, ''));
  }
  const given = names.join('') || initials.join('') || 'user';
  return initials.length ? `${given}.${initials.join('')}` : given;
}

async function uniqueUsername(db, base) {
  let candidate = base;
  for (let n = 2; await db('users').where({ username: candidate }).first(); n++) candidate = `${base}${n}`;
  return candidate;
}

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,59}$/;

module.exports = { suggestUsername, uniqueUsername, USERNAME_RE };
