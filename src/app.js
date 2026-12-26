'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const auth = require('./auth');

function createApp(db) {
  const app = express();
  const assetV = Date.now().toString(36); // new on every start, so a deploy busts the 7-day /static cache
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.set('trust proxy', 1); // Hostinger and Cloudflare sit in front of the app
  app.disable('x-powered-by');

  const mediaHost = require('./storage').mediaOrigin();
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', ...(mediaHost ? [mediaHost] : [])],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        scriptSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  }));
  app.use((req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next(); });

  app.use('/static', express.static(path.join(config.root, 'public'), { maxAge: config.isProd ? '7d' : 0 }));
  app.get('/favicon.ico', (req, res) => res.redirect(301, '/static/favicon.svg'));
  app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
  app.get('/health', (req, res) => res.json({ ok: true }));

  app.use((req, res, next) => { res.locals.path = req.path; res.locals.assetV = assetV; res.locals.pinLength = config.pin ? config.pin.length : 0; res.locals.user = null; res.locals.csrfToken = ''; res.locals.roleLabels = auth.ROLE_LABELS; next(); });
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(auth.sessionMiddleware(db));
  app.use(auth.csrfProtect);

  app.use(require('./routes/auth')(db));
  app.use('/admin', require('./routes/admin')(db));
  app.use(require('./routes/gallery')(db));
  app.use(require('./routes/messages')(db));
  app.use(require('./routes/wall')(db));
  app.use(require('./routes/yearbook')(db));

  app.use((req, res) => res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).render('error', { title: 'Something went wrong', message: 'Please try again in a moment.' });
  });
  return app;
}

module.exports = { createApp };
