const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db/database');
const { requireLogin } = require('../middleware/auth');
const {
  isValidBio,
  isValidDisplayName,
  isValidPassword,
  isValidAdminPassword,
  isValidReason,
  isValidRecipientName,
  isValidAddress,
  isValidAddressDetail,
  isValidPhone
} = require('../utils/validators');
const { fileReport } = require('../utils/moderation');
const { listSellerReviews, getSellerRatingStats } = require('../utils/reviews');

const router = express.Router();
const BCRYPT_ROUNDS = 12;

const getUserByPublicId = db.prepare(
  'SELECT id, public_id, username, display_name, bio, status, report_count, created_at FROM users WHERE public_id = ?'
);
const getUserWithHash = db.prepare('SELECT * FROM users WHERE id = ?');
const getUserByDisplayNameExcluding = db.prepare('SELECT id FROM users WHERE display_name = ? AND id != ?');
const updateBio = db.prepare('UPDATE users SET bio = ? WHERE id = ?');
const updateDisplayName = db.prepare('UPDATE users SET display_name = ? WHERE id = ?');
const updateDefaultShipping = db.prepare(
  `UPDATE users
   SET default_recipient_name = ?, default_address = ?, default_address_detail = ?, default_phone = ?
   WHERE id = ?`
);
const updatePassword = db.prepare("UPDATE users SET password_hash = ?, password_changed_at = datetime('now') WHERE id = ?");
const listProductsBySeller = db.prepare(
  "SELECT id, name, price, image_path, status FROM products WHERE seller_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY created_at DESC"
);

// My page: view/update bio and password.
router.get('/mypage', requireLogin, (req, res) => {
  res.render('mypage', { title: '마이페이지', error: null, success: null });
});

// Profile info (display name, bio, default shipping address) — deliberately
// a *separate* form/route from the password change below. They used to be
// one combined form, and browser/password-manager autofill kept unpredictably
// dropping values into the password fields (current, or even the new-password
// ones) on page load even when the user only meant to edit their nickname —
// any non-empty password field then got misread as "the user wants to change
// their password", surfacing a confusing password error and blocking the
// unrelated save. Splitting into independent forms/routes means autofill in
// the password fields can no longer affect this submission at all — they're
// not even in the same <form>.
router.post('/mypage', requireLogin, (req, res, next) => {
  try {
    const { bio } = req.body;
    const displayName = (req.body.displayName || '').trim();

    if (!isValidBio(bio || '')) {
      return res.status(400).render('mypage', { title: '마이페이지', error: '소개글은 500자 이하로 입력해 주세요.', success: null });
    }
    if (!isValidDisplayName(displayName)) {
      return res.status(400).render('mypage', { title: '마이페이지', error: '표시 이름을 입력해 주세요. (30자 이하)', success: null });
    }
    if (getUserByDisplayNameExcluding.get(displayName, req.user.id)) {
      return res.status(409).render('mypage', { title: '마이페이지', error: '이미 사용 중인 표시 이름입니다.', success: null });
    }

    // Each default-shipping field is optional — blank clears it — but if
    // filled in, it has to pass the same checks as the checkout-time form.
    const defaultRecipientName = (req.body.defaultRecipientName || '').trim();
    const defaultAddress = (req.body.defaultAddress || '').trim();
    const defaultAddressDetail = (req.body.defaultAddressDetail || '').trim();
    const defaultPhone = (req.body.defaultPhone || '').trim();
    if (
      (defaultRecipientName && !isValidRecipientName(defaultRecipientName)) ||
      (defaultAddress && !isValidAddress(defaultAddress)) ||
      !isValidAddressDetail(defaultAddressDetail) ||
      (defaultPhone && !isValidPhone(defaultPhone))
    ) {
      return res.status(400).render('mypage', {
        title: '마이페이지',
        error: '기본 배송지 정보를 확인해 주세요. (주소는 5자 이상, 전화번호는 숫자와 - 9~15자)',
        success: null
      });
    }

    updateBio.run(bio || '', req.user.id);
    updateDisplayName.run(displayName, req.user.id);
    updateDefaultShipping.run(defaultRecipientName, defaultAddress, defaultAddressDetail, defaultPhone, req.user.id);

    // req.user (== res.locals.currentUser — middleware/auth.js's loadCurrentUser
    // points both at the same object) was loaded *before* this request's DB
    // writes above, so without patching it here the page we're about to render
    // would still show the old values until the next navigation.
    Object.assign(req.user, {
      bio: bio || '',
      display_name: displayName,
      default_recipient_name: defaultRecipientName,
      default_address: defaultAddress,
      default_address_detail: defaultAddressDetail,
      default_phone: defaultPhone
    });
    res.render('mypage', { title: '마이페이지', error: null, success: '저장되었습니다.' });
  } catch (err) {
    next(err);
  }
});

router.post('/mypage/password', requireLogin, async (req, res, next) => {
  try {
    const { currentPassword, newPassword, newPasswordConfirm } = req.body;

    const user = getUserWithHash.get(req.user.id);
    const ok = await bcrypt.compare(currentPassword || '', user.password_hash);
    if (!ok) {
      return res.status(400).render('mypage', { title: '마이페이지', error: '현재 비밀번호가 올바르지 않습니다.', success: null });
    }
    // Admin accounts are held to the stricter policy (2.5/3.3 참고) — longer,
    // and all four character classes mandatory, not just letters+digits.
    const passwordIsValid = req.user.role === 'admin' ? isValidAdminPassword(newPassword) : isValidPassword(newPassword);
    if (!passwordIsValid) {
      return res.status(400).render('mypage', {
        title: '마이페이지',
        error:
          req.user.role === 'admin'
            ? '관리자 비밀번호는 대문자·소문자·숫자·특수문자(!@#$%^&*_+=?-)를 모두 포함해 14~100자로 입력해 주세요.'
            : '새 비밀번호는 영문과 숫자를 각각 1자 이상 포함해 10~100자로 입력해 주세요. (특수문자 !@#$%^&*_+=?- 도 사용 가능)',
        success: null
      });
    }
    if (newPassword !== newPasswordConfirm) {
      return res.status(400).render('mypage', { title: '마이페이지', error: '새 비밀번호가 일치하지 않습니다.', success: null });
    }

    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    updatePassword.run(hash, req.user.id);
    res.render('mypage', { title: '마이페이지', error: null, success: '비밀번호가 변경되었습니다.' });
  } catch (err) {
    next(err);
  }
});

// Public profile view. Looked up by the opaque public_id (never the
// sequential numeric id) so profiles can't be browsed by incrementing a number.
router.get('/users/:publicId', requireLogin, (req, res) => {
  const profile = getUserByPublicId.get(req.params.publicId);
  if (!profile) {
    return res.status(404).render('error', { title: '사용자를 찾을 수 없습니다', message: '존재하지 않는 사용자입니다.' });
  }
  const products = listProductsBySeller.all(profile.id);
  res.render('profile', {
    title: `${profile.display_name}님의 프로필`,
    profile,
    products,
    reviews: listSellerReviews(profile.id),
    ratingStats: getSellerRatingStats(profile.id)
  });
});

router.post('/users/:publicId/report', requireLogin, (req, res) => {
  const profile = getUserByPublicId.get(req.params.publicId);
  if (!profile) {
    return res.status(404).render('error', { title: '사용자를 찾을 수 없습니다', message: '존재하지 않는 사용자입니다.' });
  }

  const reason = (req.body.reason || '').trim();
  if (!isValidReason(reason)) {
    req.session.flash = '신고 사유를 1자 이상 500자 이하로 입력해 주세요.';
    return res.redirect(`/users/${profile.public_id}`);
  }

  const result = fileReport(req.user.id, 'user', profile.id, reason);
  req.session.flash = result.ok ? '신고가 접수되었습니다.' : result.error;
  res.redirect(`/users/${profile.public_id}`);
});

module.exports = router;
