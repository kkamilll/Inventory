'use strict';
const os = require('os');
const path = require('path');
const express = require('express');
const config = require('./config');
const { init, db } = require('./db');
const { HttpError } = require('./util');
const { ensureAdmin } = require('./bootstrap');
const { startScheduler } = require('./jobs');

async function createApp() {
  await init();
  await ensureAdmin();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    // CSP: tylko własne skrypty — nawet gdyby ktoś przemycił HTML, przeglądarka nie wykona wstrzykniętego kodu.
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
      "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'",
      "form-action 'self'", "frame-ancestors 'self'",
    ].join('; '));
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    next();
  });

  app.use('/api', require('./routes'));
  app.use(express.static(config.publicDir, { maxAge: config.production ? '1h' : 0 }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.accepts('html')) return res.sendFile(path.join(config.publicDir, 'index.html'));
    next();
  });

  // Obsługa błędów
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message || 'Błąd serwera';
    const msg = String(err.message || '');
    if (err.code === '23505' || /UNIQUE constraint failed/.test(msg)) {
      status = 409;
      message = 'Rekord o takiej wartości już istnieje (np. numer inwentarzowy lub e-mail)';
    } else if (err.code === '23503' || /FOREIGN KEY constraint failed/.test(msg)) {
      status = 409;
      message = 'Nie można wykonać operacji — rekord jest powiązany z innymi danymi';
    } else if (err.type === 'entity.too.large') {
      status = 413;
      message = 'Plik lub dane są za duże';
    } else if (err.type === 'entity.parse.failed') {
      status = 400;
      message = 'Nieprawidłowy format danych';
    }
    if (status >= 500) {
      console.error(err);
      if (config.production) message = 'Wewnętrzny błąd serwera';
    }
    res.status(status).json({ error: message, details: err instanceof HttpError ? err.details : undefined });
  });
  return app;
}

if (require.main === module) {
  createApp()
    .then((app) => {
      startScheduler();
      const server = app.listen(config.port, config.host, () => {
        console.log(`\n  Inwentaryzacja działa (${db.describe})`);
        console.log(`  → http://localhost:${config.port}`);
        if (config.host === '0.0.0.0') {
          for (const list of Object.values(os.networkInterfaces())) {
            for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  → http://${n.address}:${config.port}  (sieć lokalna)`);
          }
        }
        console.log('');
      });
      const shutdown = () => server.close(() => Promise.resolve(db.close && db.close()).finally(() => process.exit(0)));
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
    })
    .catch((e) => {
      console.error('Nie udało się uruchomić aplikacji:', e);
      process.exit(1);
    });
}

module.exports = { createApp };
