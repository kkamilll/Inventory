'use strict';
// Wysyłka e-maili przez SMTP (konfiguracja w .env: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM).
const nodemailer = require('nodemailer');
const { HttpError } = require('./util');

let transport = null;

function smtpConfigured() {
  return !!process.env.SMTP_HOST;
}

function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

async function sendMail({ to, subject, html, text }) {
  if (!smtpConfigured()) throw new HttpError(400, 'Serwer poczty nie jest skonfigurowany — ustaw SMTP_HOST (i dane logowania) w pliku .env');
  return getTransport().sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, html, text });
}

module.exports = { smtpConfigured, sendMail };
