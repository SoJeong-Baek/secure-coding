const db = require('../db/database');
const { isCurrentlySuspended } = require('../utils/suspension');
const { isPasswordRotationDue } = require('../utils/adminPasswordPolicy');

const getUserById = db.prepare(
  `SELECT id, public_id, username, display_name, bio, status, role, report_count, suspended_until, suspended_reason,
          balance, password_changed_at, created_at,
          default_recipient_name, default_address, default_address_detail, default_phone
   FROM users WHERE id = ?`
);

// Loads the logged-in user (if any) onto req.user / res.locals.currentUser for every request.
// Also catches the case where a session references a user that no longer exists,
// or that has since gone dormant (report threshold) or been suspended by an admin.
function loadCurrentUser(req, res, next) {
  if (req.session && req.session.userId) {
    const user = getUserById.get(req.session.userId);
    if (user && user.status === 'active' && !isCurrentlySuspended(user)) {
      req.user = user;
      res.locals.currentUser = user;
      return next();
    }
    // Stale session, dormant/deleted account, or active suspension: force logout.
    req.session.destroy(() => {
      res.locals.currentUser = null;
      next();
    });
    return;
  }
  res.locals.currentUser = null;
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) {
    req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  next();
}

// Every /admin/* route uses this, so a rotation-overdue admin gets funneled
// to /admin/force-password-change no matter which admin page they try first
// — that route itself is guarded separately (requireLogin + its own role
// check) so it doesn't loop back through this check.
function requireAdmin(req, res, next) {
  if (!req.user) {
    req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  if (req.user.role !== 'admin') {
    return res.status(403).render('error', { title: '권한 없음', message: '관리자만 접근할 수 있습니다.' });
  }
  if (isPasswordRotationDue(req.user)) {
    return res.redirect('/admin/force-password-change');
  }
  next();
}

function redirectIfLoggedIn(req, res, next) {
  if (req.user) return res.redirect('/');
  next();
}

module.exports = { loadCurrentUser, requireLogin, requireAdmin, redirectIfLoggedIn };
