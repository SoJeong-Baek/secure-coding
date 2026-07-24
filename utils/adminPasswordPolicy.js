const config = require('../config');

// SQLite's datetime('now') stores 'YYYY-MM-DD HH:MM:SS' in UTC with no
// timezone marker — the bare Date constructor would parse that as local
// time, so it's converted to an unambiguous ISO string first.
function parseSqliteDatetime(value) {
  return new Date(`${value.replace(' ', 'T')}Z`);
}

// A NULL password_changed_at (accounts that predate this column, or an
// existing user who was just promoted to admin — see db/createAdmin.js)
// counts as overdue: there's no evidence the current password ever met the
// admin policy, so a rotation is forced rather than assumed fine.
function isPasswordRotationDue(user) {
  if (!user || user.role !== 'admin') return false;
  if (!user.password_changed_at) return true;
  const changedAt = parseSqliteDatetime(user.password_changed_at);
  const maxAgeMs = config.adminPasswordMaxAgeDays * 24 * 60 * 60 * 1000;
  return Date.now() - changedAt.getTime() > maxAgeMs;
}

module.exports = { isPasswordRotationDue };
