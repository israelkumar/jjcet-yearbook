'use strict';
// The birthday calendar. Only the day and month are used here, never the birth year.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function dayMonth(dob) {
  const m = /^(\d{1,2})-(\d{1,2})-\d{4}$/.exec(dob || '');
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  // 2000 is a leap year, so 29 February is accepted.
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2000, month, 0)).getUTCDate()) return null;
  return { day, month };
}

// Wishes can be written from this many days before, up to the day itself.
const WISH_DAYS = 7;

// The date in India, wherever the server runs.
function today(now = new Date()) {
  const [year, month, day] = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).split('-').map(Number);
  return { year, month, day };
}

// In a year without 29 February, that birthday is kept on the 28th.
const dateIn = (b, year) => new Date(Date.UTC(year, b.month - 1, Math.min(b.day, new Date(Date.UTC(year, b.month, 0)).getUTCDate())));

function daysUntil(b, from) {
  const start = Date.UTC(from.year, from.month - 1, from.day);
  let next = dateIn(b, from.year).getTime();
  if (next < start) next = dateIn(b, from.year + 1).getTime();
  return Math.round((next - start) / 86400000);
}

// "S. Arun Kumar" is greeted as "Arun Kumar".
const greetingName = (name) => String(name || '').replace(/^(\s*(Dr\.|[A-Za-z]\.))+\s*/, '').trim() || name;

function wishText(name, from) {
  return `Happy birthday, ${greetingName(name)}! 🎂 Wishing you good health and a wonderful year ahead.${from ? ` From ${from}, Mech 1994–98.` : ''}`;
}

module.exports = { MONTHS, WISH_DAYS, dayMonth, today, dateIn, daysUntil, wishText };
