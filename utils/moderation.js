const db = require('../db/database');
const config = require('../config');
const { isValidDuration, computeSuspendedUntil } = require('./suspension');

const insertReport = db.prepare(
  'INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)'
);
const bumpProductReportCount = db.prepare(
  'UPDATE products SET report_count = report_count + 1 WHERE id = ?'
);
const bumpUserReportCount = db.prepare(
  'UPDATE users SET report_count = report_count + 1 WHERE id = ?'
);
const blockProduct = db.prepare("UPDATE products SET status = 'blocked' WHERE id = ?");
const suspendUser = db.prepare("UPDATE users SET status = 'dormant' WHERE id = ?");
const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
// Soft-deleted (trashed) products aren't reportable — from a reporter's point
// of view they're already gone.
const getReportableProduct = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL');
const getUser = db.prepare('SELECT * FROM users WHERE id = ?');

// Returns { ok: true } or { ok: false, error } — never throws for expected validation failures.
// Applies the threshold check atomically so a burst of reports can't race past the limit.
const fileReport = db.transaction((reporterId, targetType, targetId, reason) => {
  if (targetType === 'product') {
    const product = getReportableProduct.get(targetId);
    if (!product) return { ok: false, error: '존재하지 않는 상품입니다.' };
    if (product.seller_id === reporterId) return { ok: false, error: '본인의 상품은 신고할 수 없습니다.' };
  } else if (targetType === 'user') {
    const user = getUser.get(targetId);
    if (!user) return { ok: false, error: '존재하지 않는 사용자입니다.' };
    if (user.id === reporterId) return { ok: false, error: '자기 자신은 신고할 수 없습니다.' };
  } else {
    return { ok: false, error: '잘못된 신고 대상입니다.' };
  }

  try {
    insertReport.run(reporterId, targetType, targetId, reason);
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE/.test(err.message)) {
      return { ok: false, error: '이미 신고한 대상입니다.' };
    }
    throw err;
  }

  if (targetType === 'product') {
    bumpProductReportCount.run(targetId);
    const updated = getProduct.get(targetId);
    if (updated.report_count >= config.reportThresholdProduct && updated.status !== 'blocked') {
      blockProduct.run(targetId);
    }
  } else {
    bumpUserReportCount.run(targetId);
    const updated = getUser.get(targetId);
    if (updated.report_count >= config.reportThresholdUser && updated.status !== 'dormant') {
      suspendUser.run(targetId);
    }
  }

  return { ok: true };
});

const listAllReports = db.prepare(`
  SELECT reports.id, reports.target_type, reports.target_id, reports.reason, reports.created_at,
         users.id AS reporter_id, users.public_id AS reporter_public_id, users.username AS reporter_name
  FROM reports
  JOIN users ON users.id = reports.reporter_id
  ORDER BY reports.id DESC
`);

// Reports are polymorphic (target_id points into either products or users
// depending on target_type), so there's no single SQL JOIN for the target —
// each row's target is resolved individually. Fine at this app's scale.
function listReportsWithTargets() {
  return listAllReports.all().map((r) => {
    if (r.target_type === 'product') {
      const product = getProduct.get(r.target_id);
      return {
        ...r,
        target: product && {
          id: product.id,
          label: product.name,
          status: product.status,
          report_count: product.report_count,
          deleted: !!product.deleted_at
        }
      };
    }
    const user = getUser.get(r.target_id);
    return {
      ...r,
      target: user && {
        id: user.id,
        public_id: user.public_id,
        label: user.username,
        status: user.status,
        report_count: user.report_count,
        suspended_until: user.suspended_until
      }
    };
  });
}

const setSuspension = db.prepare('UPDATE users SET suspended_until = ?, suspended_reason = ? WHERE id = ?');
const clearSuspensionAndDormant = db.prepare(
  "UPDATE users SET suspended_until = NULL, suspended_reason = NULL, status = 'active' WHERE id = ?"
);

function suspendUserByAdmin(targetUserId, durationKey, reason) {
  const target = getUser.get(targetUserId);
  if (!target) return { ok: false, error: '존재하지 않는 사용자입니다.' };
  if (target.role === 'admin') return { ok: false, error: '관리자 계정은 정지할 수 없습니다.' };
  if (!isValidDuration(durationKey)) return { ok: false, error: '잘못된 정지 기간입니다.' };

  const until = computeSuspendedUntil(durationKey);
  setSuspension.run(until, reason || null, targetUserId);
  return { ok: true };
}

function reinstateUser(targetUserId) {
  const target = getUser.get(targetUserId);
  if (!target) return { ok: false, error: '존재하지 않는 사용자입니다.' };
  clearSuspensionAndDormant.run(targetUserId);
  return { ok: true };
}

const listUsers = db.prepare(`
  SELECT id, public_id, username, role, status, report_count, suspended_until, suspended_reason, created_at
  FROM users
  ORDER BY id DESC
`);

function listAllUsers() {
  return listUsers.all();
}

module.exports = { fileReport, listReportsWithTargets, suspendUserByAdmin, reinstateUser, listAllUsers };
