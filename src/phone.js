// Numbers are stored as digits that start with a country code. Without one, India (+91) is assumed.
// The codes offered on the form; a number from anywhere else can be typed in full, starting with +.
const CODES = [
  ['91', 'India'], ['971', 'UAE'], ['966', 'Saudi Arabia'], ['974', 'Qatar'], ['968', 'Oman'], ['965', 'Kuwait'], ['973', 'Bahrain'],
  ['65', 'Singapore'], ['60', 'Malaysia'], ['94', 'Sri Lanka'], ['1', 'USA / Canada'], ['44', 'UK'], ['353', 'Ireland'],
  ['49', 'Germany'], ['33', 'France'], ['31', 'Netherlands'], ['61', 'Australia'], ['64', 'New Zealand'], ['81', 'Japan'], ['27', 'South Africa'],
];

// `code` is what the form's country box says; contact imports leave it out.
function normalizePhone(input, code) {
  const raw = String(input || '').trim();
  let d = raw.replace(/[^0-9]/g, '');
  if (raw.startsWith('+') || raw.startsWith('00')) {
    // The person wrote the country code themselves.
    d = d.replace(/^00/, '');
  } else {
    if (d.startsWith('0')) d = d.slice(1);
    const cc = String(code || '').replace(/[^0-9]/g, '') || '91';
    if (cc !== '91') d = d ? cc + d : '';
    else if (d.length === 10) d = '91' + d;
    // On the form +91 means ten digits. Contact exports often carry another code without the +.
    else if (d.length < 11 || (code && !d.startsWith('91'))) return null;
  }
  if (d.startsWith('91') && d.length !== 12) return null;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

// For filling the two boxes from a stored number.
function splitPhone(phone) {
  const d = String(phone || '');
  if (!d) return { code: '91', number: '' };
  const found = CODES.find(([c]) => d.startsWith(c));
  return found ? { code: found[0], number: d.slice(found[0].length) } : { code: '91', number: '+' + d };
}

module.exports = { CODES, normalizePhone, splitPhone };
