'use strict';
const MAX_LENGTH = 600;
const PER_DAY = 30;
const MESSAGES = {
  added: 'Your note is on the wall.',
  waiting: 'Thank you. Your note will show once an admin approves it.',
  empty: 'Write something first.',
  long: `Please keep it under ${MAX_LENGTH} characters.`,
  limit: 'That is a lot of notes for one day. Please continue tomorrow.',
  hidden: 'Hidden. Only you, its writer and admins can see it now.',
  shown: 'Showing again.',
  removed: 'Note removed.',
  wished: 'Your wish is posted.',
  closed: 'Wishes open 7 days before a birthday and close after the day.',
};

const canWrite = (user) => user.role !== 'guest';
const canHide = (user, note) => user.role === 'admin' || Boolean(note.to_member && user.memberId === note.to_member);
const canDelete = (user, note) => user.role === 'admin' || (canWrite(user) && note.author_id === user.id);

// Newest first. `to` limits it to one classmate's page, which shows everything written to them.
// Otherwise `occasion` picks the list: birthday wishes, or (empty) the signing wall.
async function notesFor(db, user, { to, occasion = null, page = 1, size = 50 } = {}) {
  const query = () => {
    const q = db('wall_notes as w');
    if (to) q.where('w.to_member', to);
    else if (occasion) q.where('w.occasion', occasion);
    else q.whereNull('w.occasion');
    // The shared guest account reads only notes written to the whole batch.
    if (user.role === 'guest') q.whereNull('w.to_member');
    // Until approved, only the writer and admins see a note. Rejected ones drop off the admin's wall.
    q.where((s) => {
      if (user.role === 'admin') s.whereNot('w.status', 'rejected'); else s.where('w.status', 'approved');
      s.orWhere('w.author_id', user.id);
    });
    // A hidden note stays visible to its writer, the person it was for, and admins.
    if (user.role !== 'admin') {
      q.where((w) => {
        w.where('w.hidden', false).orWhere('w.author_id', user.id);
        if (user.memberId) w.orWhere('w.to_member', user.memberId);
      });
    }
    return q;
  };
  const [{ n }] = await query().count({ n: '*' });
  const rows = await query().leftJoin('members as m', 'm.id', 'w.to_member')
    .orderBy('w.id', 'desc').limit(size).offset((page - 1) * size).select('w.*', 'm.name as to_name');
  const notes = rows.map((note) => ({ ...note, hidden: Boolean(note.hidden), canHide: canHide(user, note), canDelete: canDelete(user, note) }));
  return { notes, total: Number(n) };
}

module.exports = { MAX_LENGTH, PER_DAY, MESSAGES, canWrite, canHide, canDelete, notesFor };
