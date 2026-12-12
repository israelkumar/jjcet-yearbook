'use strict';
// Social profile links: which platforms we accept and who sees what.

const PLATFORMS = {
  linkedin: { label: 'LinkedIn', hosts: ['linkedin.com'] },
  facebook: { label: 'Facebook', hosts: ['facebook.com', 'fb.com'] },
  instagram: { label: 'Instagram', hosts: ['instagram.com'] },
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

function statusForConfidence(confidence) {
  return Number(confidence) >= 80 ? 'suggested' : 'pending';
}

async function linksFor(db, memberId, viewer) {
  const q = db('profile_links').where({ member_id: memberId }).orderBy([{ column: 'status' }, { column: 'confidence', order: 'desc' }]);
  if (!viewer || viewer.role !== 'admin') q.whereIn('status', PUBLIC_STATUSES);
  const rows = await q;
  return rows.map((r) => ({ ...r, label: (PLATFORMS[r.platform] || {}).label || r.platform }));
}

module.exports = { PLATFORMS, STATUSES, PUBLIC_STATUSES, platformFor, statusForConfidence, linksFor };
