'use strict';
async function audit(db, req, action, target, details) {
  await db('audit_log').insert({
    user_id: req.user ? req.user.id : null,
    username: req.user ? req.user.username : (details && details.username) || null,
    action,
    target: target || null,
    details: details ? JSON.stringify(details) : null,
    ip: req.ip || null,
  });
}
module.exports = { audit };
