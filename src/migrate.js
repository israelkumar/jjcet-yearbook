'use strict';
// Idempotent schema setup. Each step creates a table only if it is missing,
// so this runs safely on every start.

async function migrate(db) {
  await createTables(db);
  await lockDownPostgres(db);
}

async function createTables(db) {
  const has = (t) => db.schema.hasTable(t);

  if (!(await has('members'))) {
    await db.schema.createTable('members', (t) => {
      t.string('id', 40).primary(); // e.g. student_01
      t.integer('card_no');
      t.string('category', 20).notNullable(); // student | leadership | faculty
      t.string('name', 120).notNullable();
      t.string('nickname', 120);
      t.string('dob', 20); // dd-mm-yyyy as printed in 1998
      t.string('guardian', 200);
      t.text('address_1998');
      t.string('city_1998', 80);
      t.text('title_1998'); // the friends' "title" line from the booklet
      t.string('photo_key', 200);
      t.integer('source_page');
      // Present-day profile (filled by the classmate in phase 4)
      t.string('now_city', 120);
      t.string('now_country', 80);
      t.string('now_work', 200);
      t.text('now_bio');
      t.string('now_photo_key', 200);
      // Privacy (defaults: hide 1998 address and guardian, show day and month of birth)
      t.boolean('show_address_1998').notNullable().defaultTo(false);
      t.boolean('show_birth_year').notNullable().defaultTo(false);
      t.timestamps(true, true);
    });
  }

  if (!(await has('users'))) {
    await db.schema.createTable('users', (t) => {
      t.increments('id').primary();
      t.string('username', 60).notNullable().unique();
      t.string('display_name', 120).notNullable();
      t.string('role', 20).notNullable().defaultTo('classmate'); // admin | editor | classmate | guest
      t.string('password_hash', 100).notNullable();
      t.boolean('must_change_password').notNullable().defaultTo(true);
      t.boolean('locked').notNullable().defaultTo(false);
      t.string('member_id', 40).references('members.id').onDelete('SET NULL');
      t.timestamp('last_login_at');
      t.timestamps(true, true);
    });
  }

  if (!(await has('sessions'))) {
    await db.schema.createTable('sessions', (t) => {
      t.string('id_hash', 64).primary(); // sha256 of the cookie token
      t.integer('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
      t.string('csrf_token', 64).notNullable();
      t.timestamp('expires_at').notNullable();
      t.timestamp('created_at').notNullable().defaultTo(db.fn.now());
      t.index(['user_id']);
    });
  }

  if (!(await has('booklet_pages'))) {
    await db.schema.createTable('booklet_pages', (t) => {
      t.integer('page_no').primary();
      t.string('image_key', 200).notNullable();
      t.string('caption', 200);
    });
  }

  if (!(await has('settings'))) {
    await db.schema.createTable('settings', (t) => {
      t.string('key', 60).primary();
      t.text('value');
    });
  }

  if (!(await has('profile_links'))) {
    await db.schema.createTable('profile_links', (t) => {
      t.increments('id').primary();
      t.string('member_id', 40).notNullable().references('members.id').onDelete('CASCADE');
      t.string('platform', 20).notNullable(); // linkedin | facebook | instagram
      t.string('url', 400).notNullable();
      t.integer('confidence'); // 0-100 from the profile search
      t.text('evidence');
      // confirmed: checked by an admin or the classmate, shown to everyone
      // suggested: high-confidence search match, shown with an "unconfirmed" tag
      // pending:   lower-confidence match, visible only to admins until reviewed
      // rejected:  hidden
      t.string('status', 20).notNullable().defaultTo('pending');
      t.string('source', 40);
      t.string('reviewed_by', 60);
      t.timestamp('reviewed_at');
      t.timestamps(true, true);
      t.unique(['member_id', 'url']);
    });
  }

  // WhatsApp number (digits with country code, e.g. 919876543210) and whether classmates may see the button.
  if (!(await db.schema.hasColumn('members', 'phone'))) {
    await db.schema.alterTable('members', (t) => {
      t.string('phone', 20);
      t.boolean('show_phone').notNullable().defaultTo(true);
    });
  }

  // photo_key is the original picture. The AI-retouched one (portraits-hd/) is kept as an option the person can pick.
  if (!(await db.schema.hasColumn('members', 'photo_ai_key'))) {
    await db.schema.alterTable('members', (t) => {
      t.string('photo_ai_key', 200);
      t.string('photo_style', 10).notNullable().defaultTo('original'); // original | ai
    });
    const rows = await db('members').where('photo_key', 'like', 'portraits-hd/%').select('id', 'photo_key');
    for (const r of rows) {
      await db('members').where({ id: r.id }).update({ photo_ai_key: r.photo_key, photo_key: 'portraits/' + r.photo_key.split('/').pop() });
    }
  }

  // Photos classmates upload. pending: waits for an admin; approved: became the profile photo; rejected: not used.
  if (!(await has('photo_uploads'))) {
    await db.schema.createTable('photo_uploads', (t) => {
      t.increments('id').primary();
      t.string('member_id', 40).notNullable().references('members.id').onDelete('CASCADE');
      t.string('key', 200).notNullable();
      t.string('previous_key', 200);
      t.string('status', 20).notNullable().defaultTo('pending');
      t.string('checks', 80);
      t.string('uploaded_by', 60);
      t.string('reviewed_by', 60);
      t.timestamp('reviewed_at');
      t.string('note', 200);
      t.timestamps(true, true);
      t.index(['member_id', 'status']);
    });
  }

  // 'portrait' is the 1998-style profile picture; 'now' is the "how I look now" photo.
  if (!(await db.schema.hasColumn('photo_uploads', 'kind'))) {
    await db.schema.alterTable('photo_uploads', (t) => {
      t.string('kind', 20).notNullable().defaultTo('portrait');
    });
  }

  // Chapter 10 photos. pending: waits for an admin; approved: in the gallery; rejected: only its uploader sees why.
  if (!(await has('gallery_photos'))) {
    await db.schema.createTable('gallery_photos', (t) => {
      t.increments('id').primary();
      t.string('key', 200).notNullable().unique();
      t.string('year', 10).notNullable();
      t.string('category', 20).notNullable();
      t.string('caption', 200);
      t.string('place', 80);
      t.integer('uploader_id').notNullable();
      t.string('uploaded_by', 120);
      t.string('status', 20).notNullable().defaultTo('pending');
      t.string('note', 200);
      t.string('reviewed_by', 60);
      t.timestamp('reviewed_at');
      t.timestamps(true, true);
      t.index(['status', 'year', 'category']);
      t.index(['uploader_id']);
    });
  }

  // Chapter 03 messages, typed in by an admin.
  if (!(await has('messages'))) {
    await db.schema.createTable('messages', (t) => {
      t.increments('id').primary();
      t.string('role', 20).notNullable();
      t.string('name', 120).notNullable();
      t.string('detail', 120);
      t.text('body').notNullable();
      t.string('photo_key', 200);
      t.timestamps(true, true);
    });
  }

  // Chapter 12 notes. to_member is empty for a note to the whole batch.
  if (!(await has('wall_notes'))) {
    await db.schema.createTable('wall_notes', (t) => {
      t.increments('id').primary();
      t.string('to_member', 40).references('members.id').onDelete('CASCADE');
      t.integer('author_id').notNullable();
      t.string('author_name', 120).notNullable();
      t.string('author_member', 40);
      t.text('body').notNullable();
      t.boolean('hidden').notNullable().defaultTo(false);
      t.timestamps(true, true);
      t.index(['to_member']);
      t.index(['author_id']);
    });
  }

  // Notes wait for an admin before others see them. pending, approved or rejected.
  if (!(await db.schema.hasColumn('wall_notes', 'status'))) {
    await db.schema.alterTable('wall_notes', (t) => {
      t.string('status', 20).notNullable().defaultTo('pending');
    });
  }

  // 'birthday' marks a wish written on the Birthdays page; other notes leave it empty.
  if (!(await db.schema.hasColumn('wall_notes', 'occasion'))) {
    await db.schema.alterTable('wall_notes', (t) => {
      t.string('occasion', 20);
    });
  }

  // Head of Department messages name the department.
  if (!(await db.schema.hasColumn('messages', 'department'))) {
    await db.schema.alterTable('messages', (t) => { t.string('department', 120); });
  }

  // Forgotten-password requests: requested, sent (link made), used, dismissed or replaced.
  if (!(await has('password_resets'))) {
    await db.schema.createTable('password_resets', (t) => {
      t.increments('id').primary();
      t.integer('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
      t.string('status', 20).notNullable();
      t.string('token_hash', 64);
      t.timestamp('requested_at').notNullable();
      t.timestamp('expires_at');
      t.index(['user_id']);
      t.index(['token_hash']);
    });
  }

  if (!(await has('audit_log'))) {
    await db.schema.createTable('audit_log', (t) => {
      t.increments('id').primary();
      t.integer('user_id').unsigned();
      t.string('username', 60);
      t.string('action', 60).notNullable();
      t.string('target', 120);
      t.text('details');
      t.string('ip', 64);
      t.timestamp('created_at').notNullable().defaultTo(db.fn.now());
      t.index(['created_at']);
    });
  }
}

// On Supabase, tables in the public schema are also reachable through its Data API.
// Row level security with no policies closes that door; the app connects as the
// database owner, which bypasses RLS, so it is unaffected.
async function lockDownPostgres(db) {
  if (db.client.config.client !== 'pg') return;
  for (const t of ['members', 'users', 'sessions', 'booklet_pages', 'settings', 'audit_log', 'profile_links', 'photo_uploads', 'gallery_photos', 'messages', 'wall_notes', 'password_resets']) {
    await db.raw('alter table ?? enable row level security', [t]);
  }
}

module.exports = { migrate };
