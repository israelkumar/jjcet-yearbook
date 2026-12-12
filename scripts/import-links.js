'use strict';
// Imports profile-search matches. Usage: npm run import-links -- <classmate_profile_candidates.csv>
// Confidence 80+ becomes "suggested" (shown with an "unconfirmed" tag); lower stays "pending" (admins only).
// A filled verified_profile_url becomes "confirmed". Re-running never downgrades a link an admin reviewed.
const fs = require('node:fs');
const { getDb } = require('../src/db');
const { migrate } = require('../src/migrate');
const { platformFor, statusForConfidence } = require('../src/links');

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}

(async () => {
  const file = process.argv[2];
  if (!file) { console.error('Usage: npm run import-links -- <csv>'); process.exit(1); }
  const db = getDb();
  await migrate(db);
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const counts = { confirmed: 0, suggested: 0, pending: 0, skipped: 0 };
  for (const r of rows) {
    const verified = r.verified_profile_url;
    const url = verified || r.candidate_url;
    const platform = url && platformFor(url);
    if (!url || !platform || !(await db('members').where({ id: r.member_id }).first())) { if (url) counts.skipped++; continue; }
    const status = verified ? 'confirmed' : statusForConfidence(r.confidence);
    const values = {
      member_id: r.member_id, platform, url,
      confidence: r.confidence ? Number(r.confidence) : null,
      evidence: r.evidence || null, source: 'profile-search',
    };
    const existing = await db('profile_links').where({ member_id: r.member_id, url }).first();
    if (existing) {
      const reviewed = Boolean(existing.reviewed_at);
      await db('profile_links').where({ id: existing.id }).update({ ...values, status: reviewed ? existing.status : status, updated_at: new Date() });
    } else {
      await db('profile_links').insert({ ...values, status });
    }
    counts[status]++;
  }
  console.log(`Links: ${counts.confirmed} confirmed, ${counts.suggested} shown as unconfirmed, ${counts.pending} waiting for review, ${counts.skipped} skipped.`);
  await db.destroy();
})().catch((e) => { console.error(e); process.exit(1); });
