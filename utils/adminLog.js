const db = require('../db/database');

const insertLog = db.prepare(
  'INSERT INTO admin_actions (admin_id, action, target_type, target_id, detail) VALUES (?, ?, ?, ?, ?)'
);
const listRecentActions = db.prepare(`
  SELECT admin_actions.id, admin_actions.action, admin_actions.target_type, admin_actions.target_id,
         admin_actions.detail, admin_actions.created_at, users.username AS admin_name
  FROM admin_actions
  JOIN users ON users.id = admin_actions.admin_id
  ORDER BY admin_actions.id DESC
  LIMIT 200
`);

// Every state-changing admin route calls this so there's always a durable
// record of who did what to whom and when — not just what the current DB
// state happens to be.
function logAdminAction(adminId, action, targetType, targetId, detail) {
  insertLog.run(adminId, action, targetType, targetId == null ? null : targetId, detail || null);
}

function listActionLog() {
  return listRecentActions.all();
}

module.exports = { logAdminAction, listActionLog };
