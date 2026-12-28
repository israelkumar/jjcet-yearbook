'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yb-test-'));
// TEST_DATABASE_URL=postgresql://... runs the same tests against Postgres (wipes that database's tables).
if (process.env.TEST_DATABASE_URL) {
  process.env.DB_CLIENT = 'postgres';
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else {
  process.env.DB_CLIENT = 'sqlite';
  process.env.SQLITE_FILE = path.join(tmp, 'test.sqlite');
}
process.env.YEARBOOK_PIN = '1994';
process.env.THUMB_RECHECK_MS = '0';
process.env.MEMBER_CACHE_MS = '0';
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_STORAGE_DIR = path.join(tmp, 'media');

const { getDb } = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');
const auth = require('../src/auth');
const { suggestUsername } = require('../src/usernames');

let server, base, db;

// Tiny cookie-keeping client.
function client() {
  let cookie = '';
  async function req(method, url, form) {
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { cookie, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const set = res.headers.getSetCookie();
    for (const c of set) {
      const [pair] = c.split(';');
      if (pair.endsWith('=')) cookie = ''; else cookie = pair;
    }
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), type: res.headers.get('content-type'), text };
  }
  const csrf = async (url = '/account/password') => {
    const r = await req('GET', url);
    const m = r.text.match(/name="_csrf" value="([^"]+)"/);
    return m && m[1];
  };
  async function upload(url, buf, token) {
    const res = await fetch(base + url, { method: 'POST', headers: { cookie, 'content-type': 'image/jpeg', 'x-csrf-token': token }, body: buf });
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  return { get: (u) => req('GET', u), post: (u, f) => req('POST', u, f), csrf, upload };
}

async function makeUser(username, role, extra = {}) {
  await db('users').insert({ username, display_name: username, role, password_hash: await auth.hashPassword('correct horse battery'), must_change_password: false, ...extra });
}

async function login(username, password = 'correct horse battery') {
  const c = client();
  const r = await c.post('/login', { username, password });
  return { c, r };
}

before(async () => {
  db = getDb();
  if (process.env.TEST_DATABASE_URL) {
    for (const t of ['wall_notes', 'messages', 'gallery_photos', 'photo_uploads', 'profile_links', 'sessions', 'audit_log', 'users', 'booklet_pages', 'settings', 'members']) await db.schema.dropTableIfExists(t);
  }
  await migrate(db);
  await db('members').insert([
    { id: 'student_01', card_no: 1, category: 'student', name: 'R. Arun', nickname: 'Gentleman', dob: '21-06-1976', guardian: 'S/o A. Testparent', address_1998: '12, Test Street, Sampletown', city_1998: 'Trichy', title_1998: 'Peace in Face', photo_key: 'portraits/student_01.jpg' },
    { id: 'student_02', card_no: 2, category: 'student', name: 'S. Arun Kumar', nickname: 'Lathe', dob: '27-07-1976', guardian: 'S/o B. Example', address_1998: 'No.1, Example Road', city_1998: 'Mannargudi' },
    { id: 'student_09', card_no: 9, category: 'student', name: 'B. Remembered Friend' },
    { id: 'leader_01', card_no: 45, category: 'leadership', name: 'P. Selvaraj', nickname: 'Chairman' },
  ]);
  fs.mkdirSync(path.join(tmp, 'media', 'portraits'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'media', 'portraits', 'student_01.jpg'), 'fakejpg');
  await makeUser('admin1', 'admin');
  await makeUser('arun.r', 'classmate', { member_id: 'student_01' });
  await makeUser('newbie', 'classmate', { must_change_password: true });
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => { server.close(); await db.destroy(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('usernames follow initials-last convention', () => {
  assert.equal(suggestUsername('R. Arun'), 'arun.r');
  assert.equal(suggestUsername('S. Arun Kumar'), 'arunkumar.s');
  assert.equal(suggestUsername('K.A. Edward William'), 'edwardwilliam.ka');
  assert.equal(suggestUsername('Dr. V. Shanmuganathan'), 'shanmuganathan.v');
});

test('signed-out visitors are sent to sign in, including for photos', async () => {
  const c = client();
  for (const url of ['/', '/class', '/booklet', '/media/portraits/student_01.jpg', '/admin']) {
    const r = await c.get(url);
    assert.equal(r.status, 302, url);
    assert.match(r.location, /^\/login/);
  }
});

test('wrong password is rejected', async () => {
  const { r } = await login('arun.r', 'nope nope nope');
  assert.equal(r.status, 401);
  assert.match(r.text, /do not match/);
});

test('temporary password forces a change before anything else', async () => {
  const { c, r } = await login('newbie');
  assert.equal(r.location, '/account/password');
  assert.equal((await c.get('/class')).location, '/account/password');
  const token = await c.csrf();
  const short = await c.post('/account/password', { _csrf: token, current: 'correct horse battery', password: 'short', confirm: 'short' });
  assert.equal(short.status, 400);
  const ok = await c.post('/account/password', { _csrf: token, current: 'correct horse battery', password: 'a much better secret', confirm: 'a much better secret' });
  assert.equal(ok.status, 302);
  assert.equal((await c.get('/class')).status, 200);
  const row = await db('users').where({ username: 'newbie' }).first();
  assert.equal(Boolean(row.must_change_password), false);
});

test('classmates cannot open admin pages', async () => {
  const { c } = await login('arun.r');
  assert.equal((await c.get('/admin')).status, 403);
  assert.equal((await c.get('/admin/users')).status, 403);
});

test('forms without the CSRF token are refused', async () => {
  const { c } = await login('admin1');
  const r = await c.post('/admin/users', { username: 'x.y', display_name: 'X', role: 'guest' });
  assert.equal(r.status, 403);
});

test('privacy: classmates do not see others\' 1998 address; admins and the person do', async () => {
  const other = (await login('newbie', 'a much better secret')).c;
  const page = await other.get('/class/student_01');
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /Test Street/);
  assert.doesNotMatch(page.text, /Testparent/);
  assert.match(page.text, /21 Jun</);
  assert.doesNotMatch(page.text, /1976/);

  const self = (await login('arun.r')).c;
  assert.match((await self.get('/class/student_01')).text, /Test Street/);
  const admin = (await login('admin1')).c;
  assert.match((await admin.get('/class/student_01')).text, /Test Street/);
});

test('signed-in users can load photos', async () => {
  const { c } = await login('arun.r');
  const r = await c.get('/media/portraits/student_01.jpg');
  assert.equal(r.status, 200);
  assert.equal((await c.get('/media/../server.js')).status === 200, false);
});

test('admin creates, resets and locks accounts', async () => {
  const { c } = await login('admin1');
  const token = await c.csrf('/admin/users');
  const created = await c.post('/admin/users', { _csrf: token, display_name: 'Prof. Guest', username: '', role: 'guest', member_id: '' });
  assert.equal(created.status, 200);
  const temp = created.text.match(/<td><code>([a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})<\/code>/)[1];
  const u = await db('users').where({ display_name: 'Prof. Guest' }).first();
  assert.equal(u.username, 'guest'); // suggested from the name, title dropped
  assert.ok((await login(u.username, temp)).r.location === '/account/password');

  const reset = await c.post(`/admin/users/${u.id}/reset-password`, { _csrf: token });
  assert.match(reset.text, /shown only once/);
  assert.match(reset.text, /Message to send/);
  assert.equal((await login(u.username, temp)).r.status, 401);

  await c.post(`/admin/users/${u.id}`, { _csrf: token, display_name: 'Prof. Guest', role: 'guest', member_id: '', locked: 'on' });
  const newTemp = reset.text.match(/<td><code>([a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})<\/code>/)[1];
  assert.equal((await login(u.username, newTemp)).r.status, 403);
});

test('admin cannot demote themselves', async () => {
  const { c } = await login('admin1');
  const token = await c.csrf('/admin/users');
  const me = await db('users').where({ username: 'admin1' }).first();
  const r = await c.post(`/admin/users/${me.id}`, { _csrf: token, display_name: 'admin1', role: 'classmate', member_id: '' });
  assert.equal(r.status, 400);
});

test('bulk create makes one account per graduate without one', async () => {
  const { c } = await login('admin1');
  const token = await c.csrf('/admin/users');
  const r = await c.post('/admin/users/bulk-classmates', { _csrf: token });
  assert.match(r.text, /1 classmate accounts created/);
  assert.match(r.text, /arunkumar\.s/);
  const again = await c.post('/admin/users/bulk-classmates', { _csrf: token });
  assert.match(again.text, /0 classmate accounts created/);
});

test('every action is in the activity log', async () => {
  const actions = (await db('audit_log').select('action')).map((r) => r.action);
  for (const a of ['login', 'login_failed', 'password_changed', 'user_created', 'password_reset', 'user_updated', 'bulk_classmates_created']) {
    assert.ok(actions.includes(a), `missing ${a}: ${[...new Set(actions)]}`);
  }
});

test('profile links: classmates see confirmed and suggested only; admins review the rest', async () => {
  const { platformFor } = require('../src/links');
  assert.equal(platformFor('https://in.linkedin.com/in/someone'), 'linkedin');
  assert.equal(platformFor('http://facebook.com/x'), null); // https only
  assert.equal(platformFor('javascript:alert(1)'), null);
  assert.equal(platformFor('https://evil.example/linkedin.com'), null);

  await db('profile_links').insert([
    { member_id: 'student_01', platform: 'linkedin', url: 'https://www.linkedin.com/in/test-high', confidence: 92, status: 'suggested' },
    { member_id: 'student_01', platform: 'instagram', url: 'https://www.instagram.com/test-low', confidence: 20, status: 'pending' },
  ]);
  const classmate = (await login('newbie', 'a much better secret')).c;
  const page = await classmate.get('/class/student_01');
  assert.match(page.text, /test-high/);
  assert.match(page.text, /unconfirmed/);
  assert.doesNotMatch(page.text, /test-low/);

  const { c } = await login('admin1');
  const adminPage = await c.get('/class/student_01');
  assert.match(adminPage.text, /test-low/);
  const token = await c.csrf('/admin/links');
  const low = await db('profile_links').where({ url: 'https://www.instagram.com/test-low' }).first();
  await c.post(`/admin/links/${low.id}`, { _csrf: token, action: 'confirm', back: '/admin/links' });
  assert.match((await classmate.get('/class/student_01')).text, /test-low/);
  assert.equal((await classmate.post(`/admin/links/${low.id}`, { _csrf: token, action: 'hide' })).status, 403);
});

test('social links: only the classmate themselves or an admin can add and remove', async () => {
  const { normalizeUrl } = require('../src/links');
  assert.equal(normalizeUrl('x.com/someone'), 'https://x.com/someone');
  assert.equal(normalizeUrl('http://twitter.com/someone#top'), 'https://twitter.com/someone');
  assert.equal(normalizeUrl('https://evil.example/x.com/a'), null);
  assert.equal(normalizeUrl('javascript:alert(1)'), null);

  const owner = (await login('arun.r')).c;
  const token = await owner.csrf('/class/student_01');
  assert.match((await owner.get('/class/student_01')).text, /Add your links/);

  const bad = await owner.post('/class/student_01/links', { _csrf: token, url: 'https://evil.example/a' });
  assert.match(bad.location, /links=unsupported/);
  for (const u of ['https://www.facebook.com/arun.test', 'instagram.com/arun.test', 'https://x.com/arun_test', 'linkedin.com/in/arun-test']) {
    assert.match((await owner.post('/class/student_01/links', { _csrf: token, url: u })).location, /links=added/);
  }
  const page = (await owner.get('/class/student_01')).text;
  for (const s of ['facebook.com/arun.test', 'instagram.com/arun.test', 'x.com/arun_test', 'linkedin.com/in/arun-test']) assert.match(page, new RegExp(s.replace(/\./g, '\.')));
  assert.match((await owner.post('/class/student_01/links', { _csrf: token, url: 'x.com/arun_test' })).location, /links=duplicate/);

  // another classmate neither sees the form nor can post
  const other = (await login('newbie', 'a much better secret')).c;
  assert.doesNotMatch((await other.get('/class/student_01')).text, /Add your links/);
  const otherToken = await other.csrf('/class/student_01');
  assert.equal((await other.post('/class/student_01/links', { _csrf: otherToken, url: 'x.com/hack' })).status, 403);
  const row = await db('profile_links').where({ url: 'https://x.com/arun_test' }).first();
  assert.equal((await other.post(`/class/student_01/links/${row.id}/delete`, { _csrf: otherToken })).status, 403);
  // the owner cannot touch someone else's page either
  assert.equal((await owner.post('/class/student_02/links', { _csrf: token, url: 'x.com/hack' })).status, 403);

  // owner removes one; an admin removes another
  await owner.post(`/class/student_01/links/${row.id}/delete`, { _csrf: token });
  assert.equal(await db('profile_links').where({ id: row.id }).first(), undefined);
  const admin = (await login('admin1')).c;
  const aToken = await admin.csrf('/class/student_02');
  assert.match((await admin.post('/class/student_02/links', { _csrf: aToken, url: 'https://www.linkedin.com/in/lathe' })).location, /links=added/);
  const lathe = await db('profile_links').where({ member_id: 'student_02' }).first();
  await admin.post(`/class/student_02/links/${lathe.id}/delete`, { _csrf: aToken });
  assert.equal(await db('profile_links').where({ member_id: 'student_02' }).first(), undefined);
});

test('links import: everything lands as waiting for review, even high confidence', async () => {
  const { c } = await login('admin1');
  const token = await c.csrf('/admin/links');
  const csv = 'member_id,candidate_url,confidence,evidence\nstudent_02,https://www.linkedin.com/in/lathe-import,95,"Says JJ College, Trichy"\nstudent_02,https://evil.example/x,90,bad\nnope,https://www.linkedin.com/in/ghost,90,no member';
  const r = await c.post('/admin/links/import', { _csrf: token, csv });
  assert.match(decodeURIComponent(r.location), /Added 1 for review, skipped 2/);
  const row = await db('profile_links').where({ url: 'https://www.linkedin.com/in/lathe-import' }).first();
  assert.equal(row.status, 'pending');
  const classmate = (await login('newbie', 'a much better secret')).c;
  assert.doesNotMatch((await classmate.get('/class/student_02')).text, /lathe-import/);
  assert.equal((await classmate.post('/admin/links/import', { _csrf: await classmate.csrf('/class/student_02'), csv })).status, 403);
});

test('suggested links: the classmate can confirm or reject them, others cannot', async () => {
  await db('profile_links').insert({ member_id: 'student_01', platform: 'facebook', url: 'https://www.facebook.com/arun.maybe', confidence: 88, status: 'suggested', source: 'profile-search' });
  const link = await db('profile_links').where({ url: 'https://www.facebook.com/arun.maybe' }).first();
  const owner = (await login('arun.r')).c;
  const page = (await owner.get('/class/student_01')).text;
  assert.match(page, /unconfirmed/);
  assert.match(page, /Yes, confirm/);
  assert.match(page, /No, not me/);
  const other = (await login('newbie', 'a much better secret')).c;
  const op = (await other.get('/class/student_01')).text;
  assert.match(op, /unconfirmed/);
  assert.doesNotMatch(op, /Yes, confirm/);
  assert.equal((await other.post(`/class/student_01/links/${link.id}/confirm`, { _csrf: await other.csrf('/class/student_01') })).status, 403);
  const token = await owner.csrf('/class/student_01');
  await owner.post(`/class/student_01/links/${link.id}/confirm`, { _csrf: token });
  assert.equal((await db('profile_links').where({ id: link.id }).first()).status, 'confirmed');
  assert.doesNotMatch((await owner.get('/class/student_01')).text, new RegExp(`/links/${link.id}/confirm`));
  await owner.post(`/class/student_01/links/${link.id}/delete`, { _csrf: token });
  assert.equal((await db('profile_links').where({ id: link.id }).first()).status, 'rejected');
  assert.doesNotMatch((await other.get('/class/student_01')).text, /arun\.maybe/);
});

test('whatsapp: button for signed-in classmates, not guests; the person can hide it', async () => {
  const { normalizePhone } = require('../src/phone');
  assert.equal(normalizePhone('+91 98765 43210'), '919876543210');
  assert.equal(normalizePhone('098765 43210'), '919876543210');
  assert.equal(normalizePhone('12'), null);

  const admin = (await login('admin1')).c;
  const token = await admin.csrf('/admin/phones');
  const r = await admin.post('/admin/phones/import', { _csrf: token, csv: 'member_id,phone\nstudent_01,+91 98765 43210\nnope,+91 98765 43211\nstudent_02,12' });
  assert.match(decodeURIComponent(r.location), /Saved 1 numbers, skipped 2/);

  const other = (await login('newbie', 'a much better secret')).c;
  assert.match((await other.get('/class/student_01')).text, /https:\/\/wa\.me\/919876543210/);
  assert.doesNotMatch((await other.get('/class/student_02')).text, /wa\.me/);
  // the passcode guest never sees it
  const guest = client();
  await guest.post('/pin', { pin: '1994' });
  const gp = await guest.get('/class/student_01');
  assert.equal(gp.status, 200);
  assert.doesNotMatch(gp.text, /wa\.me/);

  const owner = (await login('arun.r')).c;
  const t = await owner.csrf('/class/student_01');
  assert.match((await owner.get('/class/student_01')).text, /Hide my WhatsApp button/);
  assert.equal((await other.post('/class/student_01/whatsapp', { _csrf: await other.csrf('/class/student_01'), show: '0' })).status, 403);
  await owner.post('/class/student_01/whatsapp', { _csrf: t, show: '0' });
  assert.doesNotMatch((await other.get('/class/student_01')).text, /wa\.me/);
  assert.match((await owner.get('/class/student_01')).text, /Show my WhatsApp button/);
  assert.equal((await other.post('/admin/phones/import', { _csrf: await other.csrf('/class/student_01'), csv: 'member_id,phone\nstudent_02,919876543299' })).status, 403);
});

test('whatsapp number: the person and admins can set or clear it, others cannot', async () => {
  const owner = (await login('arun.r')).c;
  const other = (await login('newbie', 'a much better secret')).c;
  const t = await owner.csrf('/class/student_01');
  assert.match((await owner.get('/class/student_01')).text, /name="phone"/);
  assert.doesNotMatch((await other.get('/class/student_01')).text, /name="phone"/);
  assert.equal((await other.post('/class/student_01/phone', { _csrf: await other.csrf('/class/student_01'), phone: '9876543210' })).status, 403);
  assert.match((await owner.post('/class/student_01/phone', { _csrf: t, phone: 'abc' })).location, /phone=bad/);
  await owner.post('/class/student_01/phone', { _csrf: t, phone: '98765 43299' });
  assert.equal((await db('members').where({ id: 'student_01' }).first()).phone, '919876543299');
  assert.match((await other.get('/class/student_01')).text, /wa\.me\/919876543299/);
  const admin = (await login('admin1')).c;
  await admin.post('/class/student_02/phone', { _csrf: await admin.csrf('/class/student_02'), phone: '+91 98765 43288' });
  assert.equal((await db('members').where({ id: 'student_02' }).first()).phone, '919876543288');
  await owner.post('/class/student_01/phone', { _csrf: t, phone: '' });
  assert.equal((await db('members').where({ id: 'student_01' }).first()).phone, null);
});

test('photo upload: checks, approval queue, private until approved', async () => {
  const sharp = require('sharp');
  const facecheck = require('../src/facecheck');
  const pic = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#887766' } }).jpeg().toBuffer();
  const face = (score, box) => ({ score, box });
  const owner = (await login('arun.r')).c;
  const other = (await login('newbie', 'a much better secret')).c;
  const admin = (await login('admin1')).c;
  const t = await owner.csrf('/class/student_01');
  const portrait = await pic(600, 800);

  facecheck.setDetector(async () => [face(0.9, [150, 120, 200, 260])]);
  assert.equal((await other.upload('/class/student_01/photo', portrait, await other.csrf('/class/student_01'))).status, 403);
  assert.equal((await owner.upload('/class/student_01/photo', await pic(900, 500), t)).status, 422); // wide
  assert.equal((await owner.upload('/class/student_01/photo', await pic(200, 300), t)).status, 422); // small
  assert.equal((await owner.upload('/class/student_01/photo', Buffer.from('not a picture'), t)).status, 422);

  facecheck.setDetector(async () => []);
  assert.match((await owner.upload('/class/student_01/photo', portrait, t)).json.message, /clear face/);
  facecheck.setDetector(async () => [face(0.9, [50, 100, 150, 200]), face(0.8, [350, 100, 150, 200])]);
  assert.match((await owner.upload('/class/student_01/photo', portrait, t)).json.message, /more than one face/);
  facecheck.setDetector(async () => [face(0.9, [20, 100, 80, 100])]);
  assert.match((await owner.upload('/class/student_01/photo', portrait, t)).json.message, /too small/);

  facecheck.setDetector(async () => [face(0.9, [150, 120, 200, 260])]);
  const ok = await owner.upload('/class/student_01/photo', portrait, t);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.approved, false);
  const up = await db('photo_uploads').where({ member_id: 'student_01', status: 'pending' }).first();
  assert.match(up.key, /^uploads-pending\/student_01-/);
  assert.equal((await db('members').where({ id: 'student_01' }).first()).photo_key, 'portraits/student_01.jpg');
  assert.match((await owner.get('/class/student_01')).text, /waiting for approval/);
  assert.doesNotMatch((await other.get('/class/student_01')).text, /name="photo"|data-photo-upload/);
  assert.equal((await other.get('/media/' + up.key)).status, 404);
  assert.equal((await owner.get('/media/' + up.key)).status, 200);
  assert.equal((await admin.get('/media/' + up.key)).status, 200);

  assert.match((await admin.get('/admin/photos')).text, /R. Arun/);
  assert.equal((await other.get('/admin/photos')).status, 403);
  const at = await admin.csrf('/admin/photos');
  await admin.post('/admin/photos/' + up.id, { _csrf: at, action: 'approve' });
  const after = await db('members').where({ id: 'student_01' }).first();
  assert.match(after.photo_key, /^portraits-user\/student_01-/);
  assert.equal((await other.get('/media/' + after.photo_key)).status, 200);
  assert.equal((await db('photo_uploads').where({ id: up.id }).first()).status, 'approved');

  // a rejected photo tells the person why
  await owner.upload('/class/student_01/photo', portrait, t);
  const up2 = await db('photo_uploads').where({ member_id: 'student_01', status: 'pending' }).first();
  await admin.post('/admin/photos/' + up2.id, { _csrf: at, action: 'reject', note: 'Please send an older photo' });
  assert.match((await owner.get('/class/student_01')).text, /Please send an older photo/);
  assert.equal((await db('members').where({ id: 'student_01' }).first()).photo_key, after.photo_key);

  // admin uploads for someone go straight in
  const a2 = await admin.upload('/class/student_02/photo', portrait, at);
  assert.equal(a2.json.approved, true);
  assert.match((await db('members').where({ id: 'student_02' }).first()).photo_key, /^portraits-user\/student_02-/);
  facecheck.setDetector(null);
});

test('original photo by default, AI version is the persons choice, admin loads originals', async () => {
  const sharp = require('sharp');
  await db('members').where({ id: 'student_01' }).update({ photo_key: 'portraits/student_01.jpg', photo_ai_key: 'portraits-hd/student_01.jpg', photo_style: 'original' });
  const owner = (await login('arun.r')).c;
  const other = (await login('newbie', 'a much better secret')).c;
  const admin = (await login('admin1')).c;
  let page = (await other.get('/class/student_01')).text;
  assert.match(page, /\/(media|thumb)\/portraits\/student_01\.jpg/);
  assert.doesNotMatch(page, /portraits-hd/);
  const mine = (await owner.get('/class/student_01')).text;
  assert.match(mine, /Use ai-enhanced/);
  const t = await owner.csrf('/class/student_01');
  assert.equal((await other.post('/class/student_01/photo-style', { _csrf: await other.csrf('/class/student_01'), style: 'ai' })).status, 403);
  await owner.post('/class/student_01/photo-style', { _csrf: t, style: 'ai' });
  page = (await other.get('/class/student_01')).text;
  assert.match(page, /portraits-hd\/student_01\.jpg/);
  await owner.post('/class/student_01/photo-style', { _csrf: t, style: 'original' });
  assert.doesNotMatch((await other.get('/class/student_01')).text, /portraits-hd/);

  const jpg = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#4488cc' } }).jpeg().toBuffer();
  const at = await admin.csrf('/admin/originals');
  assert.equal((await admin.upload('/admin/originals/student_02', jpg, at)).status, 200);
  assert.equal((await db('members').where({ id: 'student_02' }).first()).photo_key, 'originals/student_02.jpg');
  assert.equal((await admin.upload('/admin/originals/nope', jpg, at)).status, 404);
  assert.equal((await owner.upload('/admin/originals/student_02', jpg, t)).status, 403);
});

test('signing in lands a classmate on their own page, others on home, and a followed link wins', async () => {
  const a = await login('arun.r');
  assert.equal(a.r.location, '/class/student_01');
  const admin = await login('admin1');
  assert.equal(admin.r.location, '/');
  const c = client();
  const r = await c.post('/login', { username: 'arun.r', password: 'correct horse battery', next: '/quotes' });
  assert.equal(r.location, '/quotes');
});

test('guest accounts never see addresses, even when shared, and cannot change their password', async () => {
  await makeUser('visitor', 'guest');
  await db('members').where({ id: 'student_01' }).update({ show_address_1998: true });
  const classmate = (await login('newbie', 'a much better secret')).c;
  assert.match((await classmate.get('/class/student_01')).text, /Test Street/); // shared on purpose
  const g = (await login('visitor')).c;
  const page = await g.get('/class/student_01');
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /Test Street/);
  assert.doesNotMatch(page.text, /Testparent/);
  assert.doesNotMatch(page.text, /Add your links/);
  assert.equal((await g.get('/account/password')).status, 403);
  assert.equal((await g.get('/admin')).status, 403);
  await db('members').where({ id: 'student_01' }).update({ show_address_1998: false });
});

test('repeated failures are rate limited', async () => {
  let last;
  for (let i = 0; i < 9; i++) last = (await login('admin1', 'wrong password ' + i)).r;
  assert.equal(last.status, 429);
});

test('phone passcode: wrong code is refused, right code signs in as a limited guest', async () => {
  const c = client();
  let r = await c.post('/pin', { pin: '1111' });
  assert.equal(r.status, 401);
  r = await c.post('/pin', { pin: '12' });
  assert.equal(r.status, 400);
  r = await c.post('/pin', { pin: '1994', next: '/class' });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.text), { ok: true, next: '/class' });
  const guest = await db('users').where({ username: 'pin-guest' }).first();
  assert.equal(guest.role, 'guest');
  const home = await c.get('/');
  assert.equal(home.status, 200);
  const admin = await c.get('/admin');
  assert.equal(admin.status, 403);
  const profile = await c.get('/class/student_01');
  assert.equal(profile.status, 200);
  assert.ok(!profile.text.includes('Sampletown'), 'guest must not see the 1998 address');
  assert.ok(!profile.text.includes('Testparent'), 'guest must not see the guardian');
});

test('phone passcode: a locked pin-guest account switches the keypad off', async () => {
  await db('users').where({ username: 'pin-guest' }).update({ locked: true });
  const r = await client().post('/pin', { pin: '1994' });
  assert.equal(r.status, 403);
  await db('users').where({ username: 'pin-guest' }).update({ locked: false });
});

test('phone passcode: repeated wrong codes are rate limited, and every try is logged', async () => {
  const c = client();
  let last;
  for (let i = 0; i < 8; i++) last = await c.post('/pin', { pin: '0000' });
  assert.equal(last.status, 429);
  const good = await c.post('/pin', { pin: '1994' });
  assert.equal(good.status, 429, 'even the right code waits out the lockout');
  const actions = (await db('audit_log').select('action')).map((x) => x.action);
  for (const a of ['pin_failed', 'pin_login', 'pin_blocked']) assert.ok(actions.includes(a), a + ' is logged');
});

test('thumbnails: signed-out is sent to sign in; signed-in gets a small WebP', async () => {
  const sharp = require('sharp');
  const { getStorage } = require('../src/storage');
  const source = await sharp({ create: { width: 640, height: 800, channels: 3, background: '#556677' } }).jpeg().toBuffer();
  await getStorage().put('portraits-hd/thumbtest.jpg', source);
  const out = await client().get('/thumb/portraits-hd/thumbtest.jpg?w=160');
  assert.equal(out.status, 302);
  assert.ok(out.location.startsWith('/login'));
  await makeUser('thumbviewer', 'classmate');
  const { c } = await login('thumbviewer');
  const ok = await c.get('/thumb/portraits-hd/thumbtest.jpg?w=160');
  assert.equal(ok.status, 200);
  assert.equal(ok.type, 'image/webp');
  const bad = await c.get('/thumb/..%2Fsecret.jpg');
  assert.notEqual(bad.status, 200);
  const missing = await c.get('/thumb/portraits-hd/nothing-here.jpg');
  assert.equal(missing.status, 404);
});

test('thumbnails: replacing a photo in storage shows the new one without a restart', async () => {
  const sharp = require('sharp');
  const { getStorage } = require('../src/storage');
  const red = await sharp({ create: { width: 640, height: 800, channels: 3, background: '#aa2222' } }).jpeg().toBuffer();
  const blue = await sharp({ create: { width: 700, height: 900, channels: 3, background: '#2222aa' } }).jpeg().toBuffer();
  await getStorage().put('portraits-hd/swap.jpg', red);
  await makeUser('swapviewer', 'classmate');
  const { c } = await login('swapviewer');
  const first = await c.get('/thumb/portraits-hd/swap.jpg?w=160');
  await new Promise((r) => setTimeout(r, 20));
  await getStorage().put('portraits-hd/swap.jpg', blue);
  const second = await c.get('/thumb/portraits-hd/swap.jpg?w=160');
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.notEqual(first.text, second.text, 'the small copy was rebuilt from the new original');
});

test('the signed-in classmate comes first in the class reel and grid; others keep booklet order', async () => {
  const mine = (await login('arun.r')).c; // student_01 is first in the booklet already
  await makeUser('second.s', 'classmate', { member_id: 'student_02' });
  const c = (await login('second.s')).c;
  const order = (html, re) => [...html.matchAll(re)].map((x) => x[1]);
  const grid = /<li class="person"><a href="\/class\/(student_\d+)"/g;
  assert.deepEqual(order((await c.get('/class?view=grid')).text, grid).slice(0, 2), ['student_02', 'student_01']);
  assert.deepEqual(order((await mine.get('/class?view=grid')).text, grid).slice(0, 2), ['student_01', 'student_02']);
  for (const url of ['/', '/class']) {
    const reel = (await c.get(url)).text.split('reel-stage')[1];
    assert.equal(reel.match(/href="\/class\/(student_\d+)"/)[1], 'student_02', url);
  }
  assert.match((await c.get('/class')).text, /you first, then in the order/);
});

test('gallery: upload, approval, filters, and who may see or remove a photo', async () => {
  const sharp = require('sharp');
  const picture = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  await makeUser('snapper', 'classmate');
  await makeUser('onlooker', 'classmate');
  await makeUser('gal.guest', 'guest');
  const owner = (await login('snapper')).c;
  const other = (await login('onlooker')).c;
  const guest = (await login('gal.guest')).c;
  await makeUser('gal.admin', 'admin');
  const admin = (await login('gal.admin')).c;
  const token = await owner.csrf('/gallery');
  const send = '/gallery/photos?year=y4&category=families&caption=%3Cb%3Ehello%3C%2Fb%3E';
  assert.equal((await owner.upload('/gallery/photos?year=1999&category=sports', picture, token)).status, 422);
  assert.equal((await owner.upload('/gallery/photos?year=y1&category=__proto__', picture, token)).status, 422);
  assert.equal((await owner.upload(send, Buffer.from('not a picture'), token)).status, 422);
  assert.equal((await owner.upload(send, picture, token)).json.approved, false);
  const row = await db('gallery_photos').first();
  const media = '/media/' + row.key;
  const thumb = '/thumb/' + row.key + '?w=320';

  // Waiting: only the uploader and admins, however the address is spelled.
  assert.equal((await owner.get(media)).status, 200);
  assert.equal((await admin.get(thumb)).status, 200);
  for (const url of [media, thumb, media.replace('gallery/', 'Gallery/'), media.replace('gallery/', 'gallery./')]) {
    assert.notEqual((await other.get(url)).status, 200, url);
  }
  assert.ok(!(await other.get('/gallery')).text.includes(row.key));
  assert.match((await owner.get('/gallery')).text, /Waiting for approval/);
  assert.equal((await other.get('/admin/gallery')).status, 403);

  const adminToken = await admin.csrf('/admin/gallery');
  await admin.post('/admin/gallery', { _csrf: adminToken, action: 'approve', id: String(row.id) });
  const listed = (await other.get('/gallery?year=y4&category=families')).text;
  assert.ok(listed.includes(row.key));
  assert.ok(!listed.includes('<b>hello</b>'), 'captions are escaped');
  assert.ok(!(await other.get('/gallery?year=y1')).text.includes(row.key));
  assert.equal((await other.get(media)).status, 200);
  const stored = await sharp(path.join(tmp, 'media', row.key)).metadata();
  assert.equal(stored.width, 1600);

  // The shared guest account never sees family photos, and cannot add any.
  assert.ok(!(await guest.get('/gallery')).text.includes(row.key));
  assert.equal((await guest.get(media)).status, 404);
  assert.equal((await guest.get(thumb)).status, 404);
  const guestToken = (await guest.get('/gallery')).text.match(/name="_csrf" value="([^"]+)"/)[1];
  assert.equal((await guest.upload(send, picture, guestToken)).status, 403);

  const otherToken = await other.csrf('/gallery');
  assert.equal((await other.post(`/gallery/photos/${row.id}/delete`, { _csrf: otherToken })).status, 403);
  await owner.post(`/gallery/photos/${row.id}/delete`, { _csrf: token });
  assert.equal(await db('gallery_photos').where({ id: row.id }).first(), undefined);
  assert.ok(!fs.existsSync(path.join(tmp, 'media', row.key)), 'the file is removed too');
});

test('chapter 2: everyone reads the Chairman’s message, only an admin can write it', async () => {
  const reader = (await login('arun.r')).c;
  assert.match((await reader.get('/chairman')).text, /still to come/);
  assert.doesNotMatch((await reader.get('/chairman')).text, /<textarea/);
  const token = await reader.csrf('/class/student_01');
  assert.equal((await reader.post('/chairman', { _csrf: token, message: 'not mine to write' })).status, 403);
  await makeUser('msg.admin', 'admin');
  const admin = (await login('msg.admin')).c;
  const adminToken = await admin.csrf('/chairman');
  for (const message of ['first draft', 'Dear <b>students</b>\r\n\r\nவாழ்த்துகள்']) await admin.post('/chairman', { _csrf: adminToken, message });
  const page = (await reader.get('/chairman')).text;
  assert.match(page, /Dear &lt;b&gt;students&lt;\/b&gt;<\/p><p>வாழ்த்துகள்/);
  assert.doesNotMatch(page, /first draft/);
  assert.match((await reader.get('/')).text, /href="\/chairman"/);
});

test('chapter 3: an admin adds, edits, photographs and removes messages; others only read', async () => {
  const sharp = require('sharp');
  const picture = await sharp({ create: { width: 500, height: 600, channels: 3, background: '#445566' } }).jpeg().toBuffer();
  await makeUser('msg3.admin', 'admin');
  const admin = (await login('msg3.admin')).c;
  const reader = (await login('arun.r')).c;
  assert.match((await reader.get('/messages')).text, /No messages yet/);
  const token = await reader.csrf('/class/student_01');
  const message = { role: 'faculty', name: 'Test Lecturer', detail: 'Thermodynamics', body: 'Best <i>wishes</i>' };
  assert.equal((await reader.post('/messages', { _csrf: token, ...message })).status, 403);
  const adminToken = await admin.csrf('/messages');
  assert.match((await admin.post('/messages', { _csrf: adminToken, ...message, name: '' })).location, /done=incomplete/);
  assert.match((await admin.post('/messages', { _csrf: adminToken, ...message, role: '__proto__' })).location, /done=incomplete/);
  await admin.post('/messages', { _csrf: adminToken, ...message });
  await admin.post('/messages', { _csrf: adminToken, role: 'current_chairman', name: 'Test Chair', body: 'Welcome back' });
  let page = (await reader.get('/messages')).text;
  assert.ok(page.indexOf('Test Chair') < page.indexOf('Test Lecturer'), 'Chairman comes before faculty');
  assert.match(page, /Best &lt;i&gt;wishes/);
  assert.doesNotMatch(page, /Add a message|Edit this message/);

  const row = await db('messages').where({ name: 'Test Lecturer' }).first();
  const url = `/messages/${row.id}`;
  assert.equal((await reader.upload(url + '/photo', picture, token)).status, 403);
  assert.equal((await admin.upload(url + '/photo', picture, adminToken)).json.ok, true);
  const { photo_key: key } = await db('messages').where({ id: row.id }).first();
  assert.equal((await reader.get('/media/' + key)).status, 200);
  await admin.post(url, { _csrf: adminToken, ...message, body: 'Edited words' });
  page = (await reader.get('/messages')).text;
  assert.match(page, /Edited words/);
  assert.ok(page.includes(key), 'editing keeps the photo');
  assert.equal((await reader.post(url + '/delete', { _csrf: token })).status, 403);
  await admin.post(url + '/delete', { _csrf: adminToken });
  assert.equal(await db('messages').where({ id: row.id }).first(), undefined);
  assert.ok(!fs.existsSync(path.join(tmp, 'media', key)));
});

test('chapter 12: signing the wall, and who may see, hide or delete a note', async () => {
  await makeUser('wall.writer', 'classmate');
  await makeUser('wall.third', 'classmate');
  await makeUser('wall.guest', 'guest');
  const writer = (await login('wall.writer')).c;
  const owner = (await login('arun.r')).c; // student_01
  const third = (await login('wall.third')).c;
  const guest = (await login('wall.guest')).c;
  const token = await writer.csrf('/wall');
  assert.match((await writer.post('/wall', { _csrf: token, body: '  ' })).location, /done=empty/);
  assert.match((await writer.post('/wall', { _csrf: token, body: 'x'.repeat(601) })).location, /done=long/);
  assert.match((await writer.post('/wall', { _csrf: token, body: 'nobody', to: 'leader_01' })).location, /done=empty/);
  assert.match((await writer.post('/wall', { _csrf: token, body: 'Hello <b>batch</b>' })).location, /done=waiting/);
  const signed = await writer.post('/wall', { _csrf: token, body: 'Just for Arun', to: 'student_01', from: 'profile' });
  assert.equal(signed.location, '/class/student_01?wall=waiting#wall');

  // Waiting: the writer and admins only, not even the person it is for.
  assert.match((await writer.get('/wall')).text, /waiting for approval/);
  for (const c of [third, owner, guest]) assert.doesNotMatch((await c.get('/wall')).text, /Just for Arun|Hello/);
  assert.doesNotMatch((await owner.get('/class/student_01')).text, /Just for Arun/);
  assert.equal((await third.get('/admin/wall')).status, 403);
  await writer.post('/wall', { _csrf: token, body: 'Please reject me' });
  await makeUser('wall.admin', 'admin');
  const admin = (await login('wall.admin')).c;
  assert.match((await admin.get('/admin/wall')).text, /Just for Arun/);
  const adminToken = await admin.csrf('/admin/wall');
  const ids = await db('wall_notes').orderBy('id').select('id');
  for (const [i, row] of ids.entries()) await admin.post('/admin/wall', { _csrf: adminToken, id: String(row.id), action: i < 2 ? 'approve' : 'reject' });
  assert.doesNotMatch((await third.get('/wall')).text, /Please reject me/);
  assert.match((await writer.get('/wall')).text, /not approved/);
  const note = await db('wall_notes').where({ to_member: 'student_01' }).first();
  assert.match((await third.get('/wall')).text, /Hello &lt;b&gt;batch/);
  assert.match((await third.get('/class/student_01')).text, /Just for Arun/);

  // The shared guest reads batch notes only, and cannot write.
  const guestWall = (await guest.get('/wall')).text;
  assert.match(guestWall, /Hello/);
  assert.doesNotMatch(guestWall, /Just for Arun|Sign the wall/);
  assert.doesNotMatch((await guest.get('/class/student_01')).text, /Just for Arun/);
  const guestToken = guestWall.match(/name="_csrf" value="([^"]+)"/)[1];
  assert.equal((await guest.post('/wall', { _csrf: guestToken, body: 'hi' })).status, 403);

  const thirdToken = await third.csrf('/wall');
  assert.equal((await third.post(`/wall/${note.id}/hide`, { _csrf: thirdToken, hidden: '1' })).status, 403);
  assert.equal((await third.post(`/wall/${note.id}/delete`, { _csrf: thirdToken })).status, 403);
  const ownerToken = await owner.csrf('/class/student_01');
  assert.equal((await owner.post(`/wall/${note.id}/delete`, { _csrf: ownerToken })).status, 403);
  await owner.post(`/wall/${note.id}/hide`, { _csrf: ownerToken, hidden: '1', from: 'profile' });
  assert.doesNotMatch((await third.get('/wall')).text, /Just for Arun/);
  assert.doesNotMatch((await third.get('/class/student_01')).text, /Just for Arun/);
  assert.match((await owner.get('/class/student_01')).text, /Just for Arun/);
  assert.match((await writer.get('/wall')).text, /Just for Arun/);

  await writer.post(`/wall/${note.id}/delete`, { _csrf: token });
  assert.equal(await db('wall_notes').where({ id: note.id }).first(), undefined);
});

test('birthdays: calendar shows day and month only, with a WhatsApp wish', async () => {
  const { dayMonth, daysUntil, wishText } = require('../src/birthdays');
  assert.equal(dayMonth('31-02-1976'), null);
  assert.deepEqual(dayMonth('29-02-1976'), { day: 29, month: 2 });
  assert.equal(daysUntil({ day: 1, month: 1 }, { year: 2026, month: 12, day: 31 }), 1);
  assert.equal(daysUntil({ day: 29, month: 2 }, { year: 2027, month: 2, day: 28 }), 0);
  assert.match(wishText('S. Arun Kumar', 'Ravi'), /^Happy birthday, Arun Kumar!.*From Ravi/);

  await db('members').where({ id: 'student_02' }).update({ phone: '919876543288', show_phone: true });
  await makeUser('bday.viewer', 'classmate');
  const viewer = (await login('bday.viewer')).c;
  const june = (await viewer.get('/birthdays?month=6')).text;
  assert.match(june, /R\. Arun/);
  assert.match(june, /21 June/);
  assert.doesNotMatch(june, /1976/);
  assert.match(june, /https:\/\/wa\.me\/\?text=Happy%20birthday%2C%20Arun/);
  assert.match((await viewer.get('/birthdays?month=7')).text, /https:\/\/wa\.me\/919876543288\?text=/);
  await db('members').where({ id: 'student_02' }).update({ show_phone: false });
  assert.doesNotMatch((await viewer.get('/birthdays?month=7')).text, /919876543288/);
  assert.equal((await viewer.get('/birthdays?month=99')).status, 200);

  await makeUser('bday.guest', 'guest');
  const guest = (await login('bday.guest')).c;
  const seen = (await guest.get('/birthdays?month=6')).text;
  assert.match(seen, /R\. Arun/);
  assert.doesNotMatch(seen, /wa\.me/);
});

test('birthday wishes: shown at once, only near the day, kept off the signing wall', async () => {
  const { today } = require('../src/birthdays');
  const t = today();
  const pad = (n) => String(n).padStart(2, '0');
  const at = (days) => { const d = new Date(Date.UTC(t.year, t.month - 1, t.day + days)); return pad(d.getUTCDate()) + '-' + pad(d.getUTCMonth() + 1) + '-1976'; };
  await db('members').where({ id: 'student_02' }).update({ dob: at(3) });
  await db('members').where({ id: 'student_01' }).update({ dob: at(30) });
  await makeUser('wish.writer', 'classmate');
  await makeUser('wish.reader', 'classmate');
  await makeUser('wish.owner', 'classmate', { member_id: 'student_02' });
  await makeUser('wish.guest', 'guest');
  const writer = (await login('wish.writer')).c;
  const reader = (await login('wish.reader')).c;
  const owner = (await login('wish.owner')).c;
  const guest = (await login('wish.guest')).c;

  assert.match((await writer.get('/birthdays')).text, /action="\/birthdays\/student_02\/wish"/);
  assert.doesNotMatch((await writer.get('/birthdays')).text, /action="\/birthdays\/student_01\/wish"/);
  assert.doesNotMatch((await owner.get('/birthdays')).text, /action="\/birthdays\/student_02\/wish"/);

  const token = await writer.csrf('/birthdays');
  assert.match((await writer.post('/birthdays/student_01/wish', { _csrf: token, body: 'Too early' })).location, /done=closed/);
  assert.match((await writer.post('/birthdays/student_02/wish', { _csrf: token, body: 'Many happy returns' })).location, /done=wished/);
  assert.match((await reader.get('/birthdays')).text, /Many happy returns/);
  assert.match((await reader.get('/class/student_02')).text, /Many happy returns/);
  assert.doesNotMatch((await reader.get('/wall')).text, /Many happy returns/);
  assert.doesNotMatch((await reader.get('/birthdays')).text, /Too early/);

  assert.doesNotMatch((await guest.get('/birthdays')).text, /Many happy returns|\/wish"/);
  const guestToken = await guest.csrf('/birthdays');
  assert.equal((await guest.post('/birthdays/student_02/wish', { _csrf: guestToken, body: 'hi' })).status, 403);

  const note = await db('wall_notes').where({ occasion: 'birthday' }).first();
  await owner.post('/wall/' + note.id + '/hide', { _csrf: await owner.csrf('/birthdays'), hidden: '1', from: 'birthdays' });
  assert.doesNotMatch((await reader.get('/birthdays')).text, /Many happy returns/);
  assert.match((await owner.get('/birthdays')).text, /Many happy returns/);
});

test('whatsapp number: country code is chosen on the form, +91 when not given', async () => {
  const { normalizePhone, splitPhone } = require('../src/phone');
  assert.equal(normalizePhone('98765 43210'), '919876543210');
  assert.equal(normalizePhone('+65 9123 4567'), '6591234567');
  assert.equal(normalizePhone('9123 4567', '65'), '6591234567');
  assert.equal(normalizePhone('971501234567'), '971501234567');
  assert.equal(normalizePhone('+91 12345', '65'), null);
  assert.equal(normalizePhone('98765432101', '91'), null);
  assert.deepEqual(splitPhone('6591234567'), { code: '65', number: '91234567' });
  assert.deepEqual(splitPhone('99912345678'), { code: '91', number: '+99912345678' });

  await makeUser('code.admin', 'admin');
  const admin = (await login('code.admin')).c;
  await db('members').where({ id: 'student_01' }).update({ phone: null });
  const page = (await admin.get('/class/student_01')).text;
  assert.match(page, /<option value="91" selected>/);
  const token = await admin.csrf('/class/student_01');
  await admin.post('/class/student_01/phone', { _csrf: token, cc: '65', phone: '9123 4567' });
  assert.equal((await db('members').where({ id: 'student_01' }).first()).phone, '6591234567');
  assert.match((await admin.get('/class/student_01')).text, /<option value="65" selected>/);
});

test('gallery years: every year from 1998 to now, in order, and old "after" photos still show', async () => {
  const { yearList } = require('../src/gallery');
  const keys = Object.keys(yearList(2001));
  assert.deepEqual(keys, ['y1', 'y2', 'y3', 'y4', 'c1998', 'c1999', 'c2000', 'c2001', 'unsure']);
  await makeUser('years.admin', 'admin');
  const admin = (await login('years.admin')).c;
  const year = new Date().getUTCFullYear() - 1;
  const page = (await admin.get('/gallery')).text;
  assert.match(page, new RegExp('<option value="c' + year + '">' + year + '</option>'));
  assert.doesNotMatch(page, /After 1998/);
  assert.doesNotMatch(page, /year=c2005"/);
  const now = new Date();
  await db('gallery_photos').insert([
    { key: 'gallery/old.jpg', year: 'after', category: 'reunions', uploader_id: 1, uploaded_by: 'x', status: 'approved', created_at: now, updated_at: now },
    { key: 'gallery/new.jpg', year: 'c2005', category: 'reunions', uploader_id: 1, uploaded_by: 'x', status: 'approved', created_at: now, updated_at: now },
  ]);
  const after = (await admin.get('/gallery')).text;
  assert.match(after, /After 1998 · Reunions/);
  assert.match(after, /year=c2005"/);
  await db('gallery_photos').whereIn('key', ['gallery/old.jpg', 'gallery/new.jpg']).del();
});

test('current photo: approval first, hidden from the passcode guest, removable', async () => {
  const sharp = require('sharp');
  const picture = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#446688' } }).jpeg().toBuffer();
  await makeUser('now.admin', 'admin');
  await makeUser('now.owner', 'classmate', { member_id: 'student_02' });
  await makeUser('now.other', 'classmate');
  await makeUser('now.guest', 'guest');
  const [admin, owner, other, guest] = await Promise.all(['now.admin', 'now.owner', 'now.other', 'now.guest'].map(async (u) => (await login(u)).c));
  const url = '/class/student_02/now-photo';
  const token = await owner.csrf('/class/student_02');
  assert.equal((await other.upload(url, picture, await other.csrf('/class/student_02'))).status, 403);
  assert.equal((await owner.upload(url, Buffer.from('nope'), token)).status, 422);
  assert.equal((await owner.upload(url, picture, token)).status, 200);
  const up = await db('photo_uploads').where({ member_id: 'student_02', kind: 'now', status: 'pending' }).first();
  assert.equal((await other.get('/media/' + up.key)).status, 404);
  assert.doesNotMatch((await other.get('/class/student_02')).text, /how I look now/);
  assert.match((await owner.get('/class/student_02')).text, /waiting for approval/);
  assert.match((await admin.get('/admin/photos')).text, /Current photo/);
  await admin.post('/admin/photos/' + up.id, { _csrf: await admin.csrf('/admin/photos'), action: 'approve' });
  const key = (await db('members').where({ id: 'student_02' }).first()).now_photo_key;
  assert.match(key, /^portraits-now\//);
  assert.match((await other.get('/class/student_02')).text, /Click here to see how I look now/);
  assert.equal((await other.get('/media/' + key)).status, 200);
  assert.doesNotMatch((await guest.get('/class/student_02')).text, /how I look now/);
  assert.equal((await guest.get('/media/' + key)).status, 404);
  assert.equal((await guest.get('/thumb/' + key)).status, 404);
  await owner.post(url + '/delete', { _csrf: token });
  assert.equal((await db('members').where({ id: 'student_02' }).first()).now_photo_key, null);
  assert.equal((await other.get('/media/' + key)).status, 404);
});

test('passwords: six characters are enough, and they are typed in clear text', async () => {
  await makeUser('easy.pass', 'classmate');
  const { c } = await login('easy.pass');
  const token = await c.csrf();
  const page = await c.get('/account/password');
  assert.doesNotMatch(page.text, /type="password"/);
  const change = (password) => c.post('/account/password', { _csrf: token, current: 'correct horse battery', password, confirm: password });
  assert.equal((await change('abc12')).status, 400);
  assert.equal((await change('easy.pass')).status, 400);
  assert.equal((await change('abc123')).status, 302);
  assert.doesNotMatch((await client().get('/login')).text, /type="password"/);
});

test('forgot password: the admin makes a one-time link, and the person sets a new one', async () => {
  await makeUser('forgetful', 'classmate');
  await makeUser('boss.reset', 'admin');
  const anon = client();
  assert.match((await anon.get('/login')).text, /href="\/forgot"/);
  const known = await anon.post('/forgot', { username: 'Forgetful' });
  const unknown = await anon.post('/forgot', { username: 'nobody.here' });
  assert.equal(known.text, unknown.text);
  await anon.post('/forgot', { username: 'forgetful' }); // asking again adds nothing
  const asked = await db('password_resets as p').join('users as u', 'u.id', 'p.user_id').where('u.username', 'forgetful');
  assert.equal(asked.length, 1);

  const { c: other } = await login('forgetful');
  assert.match((await other.get('/class')).text, />Change password</);
  assert.equal((await other.get('/admin/resets')).status, 403);

  const { c: admin } = await login('boss.reset');
  const token = await admin.csrf();
  const row = await db('password_resets as p').join('users as u', 'u.id', 'p.user_id').where('u.username', 'forgetful').first('p.id');
  const made = await admin.post(`/admin/resets/${row.id}/link`, { _csrf: token });
  const path = made.text.match(/\/reset\/[\w-]+/)[0];

  const person = client();
  assert.equal((await person.get(path)).status, 200);
  assert.equal((await person.post(path, { password: 'abc', confirm: 'abc' })).status, 400);
  assert.equal((await person.post(path, { password: 'newpass1', confirm: 'newpass1' })).status, 302);
  assert.equal((await person.get(path)).status, 410);
  assert.equal((await client().post(path, { password: 'stolen11', confirm: 'stolen11' })).status, 410);
  assert.equal((await other.get('/class')).status, 302); // signed out elsewhere
  assert.equal((await login('forgetful', 'newpass1')).r.status, 302);
});

test('forgot password: WhatsApp button to the admin, with a link that opens that request after sign-in', async () => {
  const config = require('../src/config');
  config.adminWhatsApp = '919000000000';
  await makeUser('waiting.one', 'classmate');
  await makeUser('boss.wa', 'admin');
  const anon = client();
  const asked = await anon.post('/forgot', { username: 'waiting.one' });
  const href = asked.text.match(/href="(https:\/\/wa\.me\/919000000000\?text=[^"]+)"/)[1];
  assert.match(decodeURIComponent(href), /Username: waiting\.one\n.*\/admin\/resets\?for=waiting\.one$/);
  assert.match((await anon.post('/forgot', { username: 'no.such.person' })).text, /wa\.me/); // same page either way

  const target = '/admin/resets?for=waiting.one';
  assert.equal((await client().get(target)).location, '/login?next=' + encodeURIComponent(target));
  const signedIn = client();
  assert.equal((await signedIn.post('/login', { username: 'boss.wa', password: 'correct horse battery', next: target })).location, target);
  assert.match((await signedIn.get(target)).text, /card asked[\s\S]*waiting\.one/);
  assert.match((await signedIn.get('/admin/resets?for=gone')).text, /no open request/);
  config.adminWhatsApp = null;
});

test('forgot password: an admin saves the WhatsApp number on the admin page', async () => {
  await makeUser('boss.num', 'admin');
  await makeUser('plain.num', 'classmate');
  const { c: admin } = await login('boss.num');
  const _csrf = await admin.csrf();
  assert.equal((await admin.post('/admin/resets/number', { _csrf, number: '123' })).status, 400);
  const saved = await admin.post('/admin/resets/number', { _csrf, number: '+91 90000 00001' });
  assert.match(saved.text, /value="\+919000000001"/);
  const { c: other } = await login('plain.num');
  assert.equal((await other.post('/admin/resets/number', { _csrf: await other.csrf(), number: '+919000000002' })).status, 403);
  const resets = require('../src/resets');
  assert.equal(await resets.adminWhatsApp(db), '919000000001');
  await admin.post('/admin/resets/number', { _csrf, number: '' });
  assert.equal(await resets.adminWhatsApp(db), null);
});

test('messages: new roles, HoD department, and a current photo for the chairman', async () => {
  const sharp = require('sharp');
  const picture = await sharp({ create: { width: 500, height: 600, channels: 3, background: '#665544' } }).jpeg().toBuffer();
  await makeUser('roles.admin', 'admin');
  await makeUser('roles.reader', 'classmate');
  const admin = (await login('roles.admin')).c;
  const reader = (await login('roles.reader')).c;
  const _csrf = await admin.csrf('/messages');
  for (const role of ['vice_principal', 'principal', 'former_director', 'vice_chairman']) await admin.post('/messages', { _csrf, role, name: 'Person ' + role, body: 'Hello', department: 'ignored' });
  await admin.post('/messages', { _csrf, role: 'hod', name: 'Person hod', body: 'Hello', department: 'Civil Engineering' });
  const page = (await reader.get('/messages')).text;
  const at = ['vice_chairman', 'former_director', 'principal', 'vice_principal', 'hod'].map((r) => page.indexOf('Person ' + r));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.match(page, /Head of Department, Civil Engineering/);
  assert.doesNotMatch(page, /ignored/);

  const readerToken = await reader.csrf('/class/student_01');
  assert.equal((await reader.upload('/chairman/photo', picture, readerToken)).status, 403);
  assert.equal((await admin.upload('/chairman/photo', picture, _csrf)).json.ok, true);
  const { value: key } = await db('settings').where({ key: 'photo_chairman' }).first();
  assert.ok((await reader.get('/chairman')).text.includes(key));
  assert.equal((await reader.get('/media/' + key)).status, 200);
  assert.equal((await reader.post('/chairman/photo/delete', { _csrf: readerToken })).status, 403);
  await admin.post('/chairman/photo/delete', { _csrf });
  assert.equal((await reader.get('/chairman')).text.includes(key), false);
  assert.ok(!fs.existsSync(path.join(tmp, 'media', key)));
});
