const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db/database');
const config = require('../config');
const { requireAdmin, requireLogin } = require('../middleware/auth');
const {
  listReportsWithTargets,
  suspendUserByAdmin,
  reinstateUser,
  listAllUsers
} = require('../utils/moderation');
const { removeUploadedFile } = require('../utils/uploads');
const { getProductImages } = require('../utils/productImages');
const { SUSPENSION_LABELS, describeSuspension } = require('../utils/suspension');
const { logAdminAction, listActionLog } = require('../utils/adminLog');
const { isValidAdminPassword } = require('../utils/validators');

const router = express.Router();
const BCRYPT_ROUNDS = 12;

const getProductAny = db.prepare('SELECT * FROM products WHERE id = ?');
const getTrashedProduct = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NOT NULL');
const listTrash = db.prepare(`
  SELECT products.*, users.username AS seller_name, users.public_id AS seller_public_id
  FROM products JOIN users ON users.id = products.seller_id
  WHERE products.deleted_at IS NOT NULL
  ORDER BY products.deleted_at DESC
`);
const softDeleteProduct = db.prepare("UPDATE products SET deleted_at = datetime('now') WHERE id = ?");
const restoreProductStmt = db.prepare('UPDATE products SET deleted_at = NULL WHERE id = ?');
const purgeProductStmt = db.prepare('DELETE FROM products WHERE id = ?');
const getAdminWithHash = db.prepare('SELECT * FROM users WHERE id = ?');
const updateAdminPassword = db.prepare("UPDATE users SET password_hash = ?, password_changed_at = datetime('now') WHERE id = ?");
const listAllPayments = db.prepare(`
  SELECT payments.*,
         buyer.username AS buyer_name, buyer.public_id AS buyer_public_id,
         seller.username AS seller_name, seller.public_id AS seller_public_id
  FROM payments
  JOIN users AS buyer ON buyer.id = payments.buyer_id
  JOIN users AS seller ON seller.id = payments.seller_id
  ORDER BY payments.id DESC
  LIMIT 200
`);

// Re-authentication for the most severe/irreversible admin actions (permanent
// suspension, purging a trashed listing for good). A valid admin session plus
// a CSRF token proves "this browser, this admin session" — this additionally
// proves "the person at the keyboard right now still knows the password",
// which matters if a session was hijacked or left unlocked.
async function verifyAdminPassword(adminId, password) {
  const admin = getAdminWithHash.get(adminId);
  if (!admin) return false;
  return bcrypt.compare(password || '', admin.password_hash);
}

// Guarded with requireLogin + a manual role check (not requireAdmin) — this is
// exactly where a rotation-overdue admin gets redirected to, so it can't also
// bounce them back here or they'd loop forever.
router.get('/admin/force-password-change', requireLogin, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).render('error', { title: '권한 없음', message: '관리자만 접근할 수 있습니다.' });
  }
  res.render('admin/forcePasswordChange', {
    title: '관리자 비밀번호 변경 필요',
    error: null,
    maxAgeDays: config.adminPasswordMaxAgeDays
  });
});

router.post('/admin/force-password-change', requireLogin, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).render('error', { title: '권한 없음', message: '관리자만 접근할 수 있습니다.' });
    }

    const { currentPassword, newPassword, newPasswordConfirm } = req.body;
    const renderArgs = { title: '관리자 비밀번호 변경 필요', maxAgeDays: config.adminPasswordMaxAgeDays };

    const verified = await verifyAdminPassword(req.user.id, currentPassword);
    if (!verified) {
      return res.status(400).render('admin/forcePasswordChange', { ...renderArgs, error: '현재 비밀번호가 올바르지 않습니다.' });
    }
    if (!isValidAdminPassword(newPassword)) {
      return res.status(400).render('admin/forcePasswordChange', {
        ...renderArgs,
        error: '새 비밀번호는 대문자·소문자·숫자·특수문자(!@#$%^&*_+=?-)를 모두 포함해 14~100자로 입력해 주세요.'
      });
    }
    if (newPassword !== newPasswordConfirm) {
      return res.status(400).render('admin/forcePasswordChange', { ...renderArgs, error: '새 비밀번호가 일치하지 않습니다.' });
    }
    if (newPassword === currentPassword) {
      return res.status(400).render('admin/forcePasswordChange', { ...renderArgs, error: '이전과 다른 비밀번호로 변경해 주세요.' });
    }

    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    updateAdminPassword.run(hash, req.user.id);
    logAdminAction(req.user.id, 'rotate_password', 'user', req.user.id, null);
    req.session.flash = '비밀번호가 변경되었습니다.';
    res.redirect('/admin/reports');
  } catch (err) {
    next(err);
  }
});

router.get('/admin', requireAdmin, (req, res) => {
  res.redirect('/admin/reports');
});

router.get('/admin/reports', requireAdmin, (req, res) => {
  const reports = listReportsWithTargets().map((r) => {
    if (r.target && r.target_type === 'user') {
      return { ...r, target: { ...r.target, suspensionLabel: describeSuspension(r.target) } };
    }
    return r;
  });
  res.render('admin/reports', { title: '신고 관리', activeTab: 'reports', reports, durationLabels: SUSPENSION_LABELS });
});

router.get('/admin/users', requireAdmin, (req, res) => {
  const users = listAllUsers().map((u) => ({ ...u, suspensionLabel: describeSuspension(u) }));
  res.render('admin/users', { title: '회원 관리', activeTab: 'users', users, durationLabels: SUSPENSION_LABELS });
});

router.get('/admin/trash', requireAdmin, (req, res) => {
  const products = listTrash.all();
  res.render('admin/trash', { title: '상품 휴지통', activeTab: 'trash', products });
});

router.get('/admin/logs', requireAdmin, (req, res) => {
  const logs = listActionLog();
  res.render('admin/logs', { title: '관리자 활동 로그', activeTab: 'logs', logs });
});

router.get('/admin/payments', requireAdmin, (req, res) => {
  const payments = listAllPayments.all();
  res.render('admin/payments', { title: '전체 거래 내역', activeTab: 'payments', payments });
});

router.post('/admin/users/:id/suspend', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { duration, reason, currentPassword } = req.body;

  const redirectTarget = req.body.redirectTo === 'users' ? '/admin/users' : '/admin/reports';

  if (duration === 'permanent') {
    const verified = await verifyAdminPassword(req.user.id, currentPassword);
    if (!verified) {
      req.session.flash = '영구 정지는 본인 비밀번호 확인이 필요합니다. 비밀번호를 다시 입력해 주세요.';
      return res.redirect(redirectTarget);
    }
  }

  const result = suspendUserByAdmin(id, duration, (reason || '').trim() || null);
  if (result.ok) {
    logAdminAction(req.user.id, 'suspend', 'user', id, `duration=${duration}${reason ? `, reason=${reason}` : ''}`);
  }
  req.session.flash = result.ok ? '사용자를 정지했습니다.' : result.error;
  res.redirect(redirectTarget);
});

router.post('/admin/users/:id/reinstate', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const result = reinstateUser(id);
  if (result.ok) {
    logAdminAction(req.user.id, 'reinstate', 'user', id, null);
  }
  req.session.flash = result.ok ? '계정을 정상화했습니다.' : result.error;
  res.redirect(req.body.redirectTo === 'users' ? '/admin/users' : '/admin/reports');
});

router.post('/admin/products/:id/delete', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductAny.get(id);
  if (!product || product.deleted_at) {
    req.session.flash = '존재하지 않거나 이미 삭제된 상품입니다.';
    return res.redirect('/admin/reports');
  }
  softDeleteProduct.run(id);
  logAdminAction(req.user.id, 'delete_product', 'product', id, `name=${product.name}`);
  req.session.flash = '상품을 휴지통으로 이동했습니다. 필요하면 휴지통에서 복구할 수 있습니다.';
  res.redirect('/admin/reports');
});

router.post('/admin/products/:id/restore', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getTrashedProduct.get(id);
  if (!product) {
    req.session.flash = '휴지통에 없는 상품입니다.';
    return res.redirect('/admin/trash');
  }
  restoreProductStmt.run(id);
  logAdminAction(req.user.id, 'restore_product', 'product', id, `name=${product.name}`);
  req.session.flash = '상품을 복구했습니다.';
  res.redirect('/admin/trash');
});

router.post('/admin/products/:id/purge', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getTrashedProduct.get(id);
  if (!product) {
    req.session.flash = '휴지통에 없는 상품입니다.';
    return res.redirect('/admin/trash');
  }

  const verified = await verifyAdminPassword(req.user.id, req.body.currentPassword);
  if (!verified) {
    req.session.flash = '영구 삭제는 본인 비밀번호 확인이 필요합니다.';
    return res.redirect('/admin/trash');
  }

  // product_images rows cascade-delete with the product row, so grab the
  // file paths before purging or they'd be unreachable afterwards.
  const imagePaths = getProductImages(id).map((img) => img.image_path);
  purgeProductStmt.run(id);
  imagePaths.forEach(removeUploadedFile);
  logAdminAction(req.user.id, 'purge_product', 'product', id, `name=${product.name}`);
  req.session.flash = '상품을 영구 삭제했습니다.';
  res.redirect('/admin/trash');
});

module.exports = router;
