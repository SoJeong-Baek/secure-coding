const nodemailer = require('nodemailer');
const config = require('../config');

let transporter = null;
if (config.smtpHost && config.smtpUser && config.smtpPass) {
  transporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    auth: { user: config.smtpUser, pass: config.smtpPass }
  });
}

function isConfigured() {
  return transporter !== null;
}

// Same "not configured" fallback shape as utils/toss.js — callers check
// `sent` and show the value on-screen (개발 모드) instead of crashing when
// SMTP hasn't been set up yet.
async function sendMail({ to, subject, text }) {
  if (!transporter) {
    return { sent: false };
  }
  await transporter.sendMail({ from: config.smtpFrom, to, subject, text });
  return { sent: true };
}

module.exports = { sendMail, isConfigured };
