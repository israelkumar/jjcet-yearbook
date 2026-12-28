# JJCET Majestic Mech 1994–98 digital yearbook

A private yearbook web app for the first Mechanical Engineering batch of J.J. College of Engineering & Technology, Trichy. It will run at `yearbook.aiwithisrael.com`.

This is **phase 1 (foundation)** of the plan: individual accounts, roles, sign-in with a forced password change, an admin screen for accounts, an activity log, the 46 profiles and 26 booklet scans from 1998, and basic class pages with privacy defaults.

## How it works

- **Node.js + Express**, server-rendered pages (EJS), no front-end build step.
- **Database:** Postgres on Supabase in production, SQLite for local development (MySQL also supported). Tables are created automatically at start-up.
- **Photos:** a private Supabase Storage bucket in production (any S3-compatible store works, such as Cloudflare R2), a local folder in development. Every photo goes through `/media/...`, which checks the visitor is signed in and then sends a 5-minute signed link.
- **Accounts:** no public sign-up. The admin creates accounts and gets a temporary password to hand out; each person must choose their own at first sign-in. Passwords are stored as bcrypt hashes.
- **Roles:** admin, editor, classmate, guest.
- **Privacy defaults:** classmates see each other's birthday (day and month), hometown, nickname and 1998 title. The 1998 home address and parent's name are visible only to admins and to the person themselves.
- **Security:** CSRF tokens on every form, rate-limited sign-in, HTTP-only session cookies, strict Content Security Policy, `noindex` everywhere, and an activity log of sign-ins and admin changes.

## Run locally

```bash
cp .env.example .env
npm install
npm run import-1998 -- "/path/to/college-memorobilia"   # folder with data/members.json and assets/
npm run import-portraits -- "/path/to/portraits_hd_color" # optional: retouched HD colour portraits (--revert to undo)
npm run create-admin -- isru "Isru"                      # prints a temporary password
npm run dev                                              # http://localhost:3000
npm test
```

## Deploy: Hostinger app + Supabase (yearbook.aiwithisrael.com)

The app runs on Hostinger; the database **and** the photos live in one Supabase project (Postgres + Storage through its S3-compatible endpoint).

1. **Supabase project.** Create a project (Mumbai `ap-south-1` region is closest to most classmates). Save the database password.
2. **Database URL.** Project → *Connect* → **Session pooler** connection string (works over IPv4, which Hostinger needs). It looks like `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`.
3. **Photo bucket.** *Storage* → *New bucket* named `yearbook`, **private** (public off).
4. **S3 keys.** *Storage* → *S3 configuration*: copy the endpoint (`https://<ref>.storage.supabase.co/storage/v1/s3`) and region, then *New access key* and copy the Access Key ID and Secret.
5. **Hostinger app.** hPanel → *Websites* → *Add website* → *Node.js Web App* for `yearbook.aiwithisrael.com`, connect this GitHub repo, *Express* preset, Node 22, start command `npm start`.
6. **Environment variables** in the Hostinger app:
   `NODE_ENV=production`, `APP_URL=https://yearbook.aiwithisrael.com`,
   `DB_CLIENT=postgres`, `DATABASE_URL`,
   `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET=yearbook`.
7. **Load the 1998 content and the first admin** once, from your computer, with the same values in a local `.env`:
   ```bash
   npm run import-1998 -- "/path/to/college-memorobilia"
   npm run create-admin -- isru "Isru"
   ```
8. Open the site, sign in with the temporary password and choose your own. Then **Admin → Accounts → Create accounts for the 44 graduates** and save the temporary passwords it shows (shown once).

Note: Supabase pauses free projects after a week with no activity; a paid plan, or regular visits, avoids that.

Tests run on SQLite by default; `TEST_DATABASE_URL=postgresql://... npm test` runs them against Postgres.

The 1998 data and photos are personal information and are deliberately **not** stored in this repository (see `.gitignore`); they live only in the database and the private storage bucket.

## Project layout

```
src/
  server.js        start-up: migrate, then listen
  app.js           Express app, security headers, routes
  config.js        settings from environment variables / .env
  db.js, migrate.js
  auth.js          passwords, sessions, CSRF, roles, sign-in rate limit
  storage.js       S3-compatible (Supabase Storage) or local photo storage
  members.js       privacy rules for profiles
  usernames.js     "S. Arun Kumar" -> arunkumar.s
  routes/          auth, admin, yearbook pages and /media
  views/           EJS templates
public/css/app.css
scripts/           migrate, create-admin, import-1998
test/              node:test end-to-end tests
```

## Next phases

2. Yearbook sections and the admin content editor. 3. Illustrated portraits at 50. 4. Classmate contributions (now profiles, testimonials, photos, signing wall, verified profile links). 5. Book view, PDF export and launch.

## Forgotten passwords

"Forgot your password?" on the sign-in page adds a request under **Admin, then Forgotten passwords** and emails the admin. The admin creates a one-time link (24 hours) and sends it to the person, for example on WhatsApp.

The email needs these environment variables: `ADMIN_EMAIL` (who is told), `SMTP_HOST`, `SMTP_PORT` (465), `SMTP_USER`, `SMTP_PASS`, and `APP_URL` for the address in the message. With Gmail use `smtp.gmail.com` and an [app password](https://myaccount.google.com/apppasswords). Without them requests are still listed on the Admin page.

Save your number under **Admin, then Forgotten passwords** (or set `ADMIN_WHATSAPP`) to also show a **Tell the admin on WhatsApp** button after asking. The message carries a link to that request, which opens after the admin signs in. Anyone who opens the forgot page can see the number.

## Phone keypad (optional)

On phones and tablets, /login opens with a slide-to-unlock screen, then a passcode keypad. Set `YEARBOOK_PIN` (4 to 8 digits) in the Hostinger environment variables to switch it on; leave it unset and the phone intro goes straight to the username form.

The code signs people in as the limited **guest** account (`pin-guest`): no admin pages, and 1998 addresses, guardians and birth years stay hidden. To switch the keypad off at once, lock the `pin-guest` account in Admin, then Accounts. Wrong tries are limited (6 per IP per 15 minutes, 300 in all per hour) and every try is in the activity log. Anyone who needs more than guest access (admins, classmates with their own account) uses "Sign in with a username instead".
