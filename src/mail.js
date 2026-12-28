'use strict';
// Email to the yearbook admin. Needs SMTP_* and ADMIN_EMAIL in the environment;
// without them nothing is sent and requests still show on the Admin page.
const config = require('./config');

let transport = null;
function getTransport() {
  const { host, port, user, pass } = config.mail;
  if (!transport && host && user && pass) {
    transport = require('nodemailer').createTransport({ host, port, secure: port === 465, auth: { user, pass } });
  }
  return transport;
}

const isReady = () => Boolean(config.mail.to && getTransport());

async function toAdmin(subject, text) {
  if (!isReady()) return false;
  await getTransport().sendMail({ from: config.mail.from, to: config.mail.to, subject, text });
  return true;
}

// Tests swap in a fake transport.
const useTransport = (t) => { transport = t; };

module.exports = { isReady, toAdmin, useTransport };
