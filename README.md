# JJCET Majestic Mech 1994–98 digital yearbook

A private yearbook web app for the first Mechanical Engineering batch of J.J. College of Engineering & Technology, Trichy. It will run at `yearbook.aiwithisrael.com`.

This is **phase 1 (foundation)** of the plan: individual accounts, roles, sign-in with a forced password change, an admin screen for accounts, an activity log, the 46 profiles and 26 booklet scans from 1998, and basic class pages with privacy defaults.

## How it works

- **Node.js + Express**, server-rendered pages (EJS), no front-end build step.
- **Database:** MySQL in production (Hostinger), SQLite for local development. Tables are created automatically at start-up.
- **Photos:** a private Cloudflare R2 bucket in production, a local folder in development. Every photo goes through `/media/...`, which checks the visitor is signed in and then sends a 5-minute signed link.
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

## Deploy to Hostinger (yearbook.aiwithisrael.com)

1. **Cloudflare R2.** In the Cloudflare dashboard, create a bucket (for example `jjcet-yearbook`), keep it private, and create an R2 API token with *Object Read & Write* on that bucket. Note the account ID, access key ID and secret.
2. **MySQL.** In Hostinger hPanel, go to *Databases → MySQL* and create a database and user. Note the host, name, user and password.
3. **Subdomain app.** In hPanel, add a new website of type *Node.js Web App* for `yearbook.aiwithisrael.com`, connect this GitHub repository, choose the *Express* preset, Node 22, start command `npm start`.
4. **Environment variables** (hPanel, app settings):
   `NODE_ENV=production`, `APP_URL=https://yearbook.aiwithisrael.com`,
   `DB_CLIENT=mysql`, `DB_HOST`, `DB_PORT=3306`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`,
   `STORAGE_DRIVER=r2`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
5. **Load the 1998 content and the first admin** once, from your computer, with the same production variables in a local `.env` (MySQL must allow remote access from your IP in hPanel → *Remote MySQL*):
   ```bash
   npm run import-1998 -- "/path/to/college-memorobilia"
   npm run create-admin -- isru "Isru"
   ```
6. Open the site, sign in with the temporary password and choose your own. Then use **Admin → Accounts → Create accounts for the 44 graduates** and save the list of temporary passwords it shows (it is shown once).

The 1998 data and photos are personal information and are deliberately **not** stored in this repository (see `.gitignore`); they live only in the database and the R2 bucket.

## Project layout

```
src/
  server.js        start-up: migrate, then listen
  app.js           Express app, security headers, routes
  config.js        settings from environment variables / .env
  db.js, migrate.js
  auth.js          passwords, sessions, CSRF, roles, sign-in rate limit
  storage.js       R2 or local photo storage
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
