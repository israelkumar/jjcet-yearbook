'use strict';
const config = require('./config');
// Applies the privacy defaults before a profile reaches a page.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatBirthday(dob, showYear) {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(dob || '');
  if (!m) return '';
  const day = Number(m[1]);
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return '';
  return showYear ? `${day} ${month} ${m[3]}` : `${day} ${month}`;
}

// viewer: req.user. Admins (and the classmate themselves) see everything.
function presentMember(row, viewer) {
  const full = viewer && (viewer.role === 'admin' || viewer.memberId === row.id);
  const showAddress = full || (Boolean(row.show_address_1998) && !(viewer && viewer.role === 'guest'));
  return {
    id: row.id,
    cardNo: row.card_no,
    category: row.category,
    inMemoriam: config.inMemoriam.includes(row.id),
    name: row.name,
    nickname: row.nickname,
    birthday: formatBirthday(row.dob, full || Boolean(row.show_birth_year)),
    title1998: row.title_1998,
    city1998: row.city_1998,
    guardian: showAddress ? row.guardian : null,
    address1998: showAddress ? row.address_1998 : null,
    privateFieldsShownBecause: full && !(row.show_address_1998) ? (viewer.role === 'admin' ? 'admin' : 'self') : null,
    photoUrl: row.photo_key ? `/media/${row.photo_key}` : null,
    thumbUrl: row.photo_key ? `/thumb/${row.photo_key}` : null,
    // The number itself is never sent to a page: only a wa.me link, and not to the passcode guest.
    whatsappUrl: row.phone && viewer && viewer.role !== 'guest' && (row.show_phone || full) ? 'https://wa.me/' + row.phone : null,
    hasPhone: Boolean(row.phone),
    showPhone: Boolean(row.show_phone),
    sourcePage: row.source_page,
    now: {
      city: row.now_city, country: row.now_country, work: row.now_work, bio: row.now_bio,
      photoUrl: row.now_photo_key ? `/media/${row.now_photo_key}` : null,
    },
  };
}

module.exports = { presentMember, formatBirthday };
