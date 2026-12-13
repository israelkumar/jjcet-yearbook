'use strict';
// Turns what is in a contact export (+91 98765 43210, 098765 43210, ...) into digits with a country code.
// Numbers without a country code are taken as Indian mobiles.
function normalizePhone(input) {
  let d = String(input || '').replace(/[^0-9]/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return d.length >= 11 && d.length <= 15 ? d : null;
}
module.exports = { normalizePhone };
