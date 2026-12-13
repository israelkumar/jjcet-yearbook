'use strict';
// Social profile links: which platforms we accept and who sees what.

const PLATFORMS = {
  linkedin: { label: 'LinkedIn', hosts: ['linkedin.com'] },
  facebook: { label: 'Facebook', hosts: ['facebook.com', 'fb.com'] },
  instagram: { label: 'Instagram', hosts: ['instagram.com'] },
  twitter: { label: 'X (Twitter)', hosts: ['twitter.com', 'x.com'] },
};
const STATUSES = ['confirmed', 'suggested', 'pending', 'rejected'];
const PUBLIC_STATUSES = ['confirmed', 'suggested'];

// Returns the platform key for a safe https link to a known site, or null.
function platformFor(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  for (const [key, p] of Object.entries(PLATFORMS)) {
    if (p.hosts.some((h) => host === h || host.endsWith('.' + h))) return key;
  }
  return null;
}

// Turns what someone pasted into a clean https link, or null if it is not one of our sites.
function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s || s.length > 300 || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s.replace(/^\/\//, '');
  s = s.replace(/^http:\/\//i, 'https://');
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!platformFor(u.href)) return null;
  u.hash = '';
  return u.href;
}

// Admins manage anyone's links; a classmate manages only their own page.
function canManage(viewer, memberId) {
  return Boolean(viewer && (viewer.role === 'admin' || (viewer.memberId && viewer.memberId === memberId)));
}

const MAX_LINKS = 8;

function statusForConfidence(confidence) {
  return Number(confidence) >= 80 ? 'suggested' : 'pending';
}

async function linksFor(db, memberId, viewer) {
  const q = db('profile_links').where({ member_id: memberId }).orderBy([{ column: 'status' }, { column: 'confidence', order: 'desc' }]);
  if (!viewer || viewer.role !== 'admin') q.whereIn('status', PUBLIC_STATUSES);
  const rows = await q;
  return rows.map((r) => ({ ...r, label: (PLATFORMS[r.platform] || {}).label || r.platform }));
}

module.exports = { normalizeUrl, canManage, MAX_LINKS, PLATFORMS, STATUSES, PUBLIC_STATUSES, platformFor, statusForConfidence, linksFor };
