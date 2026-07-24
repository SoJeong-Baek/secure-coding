const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../db/database');
const config = require('../config');
const { redirectIfLoggedIn } = require('../middleware/auth');
const {
  isValidUsername,
  isValidDisplayName,
  isValidPassword,
  isValidName,
  isValidBirthDate,
  isValidEmail
} = require('../utils/validators');
const { isCurrentlySuspended, suspensionMessage } = require('../utils/suspension');
const { sendMail } = require('../utils/mailer');
const { generatePublicId } = require('../utils/publicId');

const router = express.Router();
const BCRYPT_ROUNDS = 12;
// Privileged sessions carry more blast radius if hijacked or left unlocked,
// so admin sessions expire much sooner than a regular user's 24h session.
const ADMIN_SESSION_MAX_AGE = 2 * 60 * 60 * 1000;

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.authRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
});

const getUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
const getUserByEmail = db.prepare('SELECT id FROM users WHERE email = ?');
const getUserByDisplayName = db.prepare('SELECT id FROM users WHERE display_name = ?');
const insertUser = db.prepare(`
  INSERT INTO users (username, display_name, password_hash, bio, name, birth_date, email, public_id, password_changed_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
`);
const findByIdentity = db.prepare('SELECT username FROM users WHERE name = ? AND birth_date = ? AND email = ?');
const updatePasswordByUserId = db.prepare(
  "UPDATE users SET password_hash = ?, password_changed_at = datetime('now') WHERE id = ?"
);

// 12 random chars from the same charset isValidPassword() accepts, minus `&`
// — this becomes the user's actual password_hash, so it must already satisfy
// that policy, but the dev-mode notice (findPassword.ejs) displays it via
// EJS's auto-escaping `<%= %>`, which would silently turn a `&` into the
// literal text "&amp;" on screen. Copy-pasting that mangled value would then
// fail to log in, so `&` is excluded here rather than special-cased in the view.
const TEMP_PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^*_+=?-';
function generateTempPassword() {
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += TEMP_PASSWORD_CHARS[bytes[i] % TEMP_PASSWORD_CHARS.length];
  }
  return out;
}

// The 년/월/일 form fields arrive as separate strings; zero-pad and join into
// the "YYYY-MM-DD" shape isValidBirthDate() expects. Any missing/non-numeric
// part just fails that validation rather than throwing here.
function combineBirthDate(year, month, day) {
  if (!year || !month || !day) return '';
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Separate, more generous limiter than authLimiter — this fires on every
// keystroke (debounced client-side, but still) while someone is typing a
// display name, so the 15-min/20-request budget meant for login/register
// attempts would exhaust almost immediately during normal use.
const displayNameCheckLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
});

// Live "이미 사용 중인가요?" check while typing a display name
// (public/js/displayNameCheck.js on register.ejs and mypage.ejs). Read-only,
// so no CSRF token needed. Reachable whether logged in or not — loadCurrentUser
// (app.js) always populates req.user when there's a session, so a logged-in
// caller's own current name correctly doesn't count as "taken" (otherwise
// re-saving your own unchanged name on mypage would falsely show as unavailable
// while you're still typing, even though the actual save already excludes it too).
router.get('/api/display-name-availability', displayNameCheckLimiter, (req, res) => {
  const name = (req.query.name || '').toString().trim();
  if (!isValidDisplayName(name)) {
    return res.json({ available: false });
  }
  const existing = getUserByDisplayName.get(name);
  // Careful with the boolean coercion here: existing && req.user && ... can
  // legitimately short-circuit to `undefined` (not `false`) when existing is
  // truthy but req.user isn't — and res.json() silently drops an `undefined`
  // property (JSON.stringify skips it), so the response would come back as
  // `{}` instead of `{ available: false }` without the explicit !!.
  const isOwnCurrentName = !!(existing && req.user && existing.id === req.user.id);
  res.json({ available: !existing || isOwnCurrentName });
});

router.get('/register', redirectIfLoggedIn, (req, res) => {
  res.render('register', {
    title: '회원가입',
    error: null,
    form: { username: '', displayName: '', name: '', birthYear: '', birthMonth: '', birthDay: '', email: '' }
  });
});

router.post('/register', redirectIfLoggedIn, authLimiter, async (req, res, next) => {
  try {
    const username = (req.body.username || '').trim();
    const displayName = (req.body.displayName || '').trim();
    const name = (req.body.name || '').trim();
    const birthYear = (req.body.birthYear || '').trim();
    const birthMonth = (req.body.birthMonth || '').trim();
    const birthDay = (req.body.birthDay || '').trim();
    const birthDate = combineBirthDate(birthYear, birthMonth, birthDay);
    const email = (req.body.email || '').trim();
    const { password, passwordConfirm } = req.body;
    const form = { username, displayName, name, birthYear, birthMonth, birthDay, email };

    if (!isValidUsername(username)) {
      return res.status(400).render('register', {
        title: '회원가입',
        error: '아이디는 영문과 숫자를 각각 1자 이상 포함해 8~20자로 입력해 주세요. (밑줄 _ 도 사용 가능)',
        form
      });
    }
    if (!isValidDisplayName(displayName)) {
      return res.status(400).render('register', {
        title: '회원가입',
        error: '표시 이름을 입력해 주세요. (30자 이하)',
        form
      });
    }
    if (!isValidPassword(password)) {
      return res.status(400).render('register', {
        title: '회원가입',
        error: '비밀번호는 영문과 숫자를 각각 1자 이상 포함해 10~100자로 입력해 주세요. (특수문자 !@#$%^&*_+=?- 도 사용 가능)',
        form
      });
    }
    if (password !== passwordConfirm) {
      return res.status(400).render('register', { title: '회원가입', error: '비밀번호가 일치하지 않습니다.', form });
    }
    if (!isValidName(name)) {
      return res.status(400).render('register', { title: '회원가입', error: '이름은 한글/영문 1~30자로 입력해 주세요. (아이디 찾기에 사용됩니다)', form });
    }
    if (!isValidBirthDate(birthDate)) {
      return res.status(400).render('register', { title: '회원가입', error: '생년월일을 정확히 입력해 주세요. (아이디 찾기에 사용됩니다)', form });
    }
    if (!isValidEmail(email)) {
      return res.status(400).render('register', { title: '회원가입', error: '올바른 이메일 주소를 입력해 주세요. (비밀번호 찾기에 사용됩니다)', form });
    }
    if (getUserByUsername.get(username)) {
      return res.status(409).render('register', { title: '회원가입', error: '이미 사용 중인 아이디입니다.', form });
    }
    if (getUserByEmail.get(email)) {
      return res.status(409).render('register', { title: '회원가입', error: '이미 사용 중인 이메일입니다.', form });
    }
    if (getUserByDisplayName.get(displayName)) {
      return res.status(409).render('register', { title: '회원가입', error: '이미 사용 중인 표시 이름입니다.', form });
    }

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const info = insertUser.run(username, displayName, hash, '', name, birthDate, email, generatePublicId());

    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = info.lastInsertRowid;
      res.redirect('/');
    });
  } catch (err) {
    next(err);
  }
});

router.get('/find-id', redirectIfLoggedIn, (req, res) => {
  res.render('findId', {
    title: '아이디 찾기',
    error: null,
    username: null,
    form: { name: '', birthYear: '', birthMonth: '', birthDay: '', email: '' }
  });
});

// Matches on name + birth_date + email (no login required — that's the
// point). Requiring all three narrows this well below "name + birthdate"
// alone, which is more likely to collide (shared names, and pre-existing
// accounts got randomly-backfilled name/birth_date — see db/database.js).
// If more than one account happens to match all three, we refuse rather than
// guess, so this can't be used to enumerate/disambiguate between accounts.
router.post('/find-id', redirectIfLoggedIn, authLimiter, (req, res) => {
  const name = (req.body.name || '').trim();
  const birthYear = (req.body.birthYear || '').trim();
  const birthMonth = (req.body.birthMonth || '').trim();
  const birthDay = (req.body.birthDay || '').trim();
  const birthDate = combineBirthDate(birthYear, birthMonth, birthDay);
  const email = (req.body.email || '').trim();
  const form = { name, birthYear, birthMonth, birthDay, email };

  if (!isValidName(name) || !isValidBirthDate(birthDate) || !isValidEmail(email)) {
    return res.status(400).render('findId', { title: '아이디 찾기', error: '이름, 생년월일, 이메일을 정확히 입력해 주세요.', username: null, form });
  }

  const matches = findByIdentity.all(name, birthDate, email);
  if (matches.length !== 1) {
    return res.status(404).render('findId', { title: '아이디 찾기', error: '일치하는 계정을 찾을 수 없습니다.', username: null, form });
  }

  res.render('findId', { title: '아이디 찾기', error: null, username: matches[0].username, form });
});

router.get('/find-password', redirectIfLoggedIn, (req, res) => {
  res.render('findPassword', { title: '비밀번호 찾기', error: null, notice: null, form: { username: '', email: '' } });
});

// Username + email must both match the *same* account, and that account must
// actually have an email on file (older accounts predating this feature may
// not). On any mismatch we return the exact same generic error — same
// anti-enumeration shape as POST /login — so this can't be used to probe
// which usernames or emails exist.
router.post('/find-password', redirectIfLoggedIn, authLimiter, async (req, res, next) => {
  try {
    const username = (req.body.username || '').trim();
    const email = (req.body.email || '').trim();
    const form = { username, email };
    const genericError = '입력하신 정보와 일치하는 계정이 없습니다.';

    if (!isValidUsername(username) || !isValidEmail(email)) {
      return res.status(400).render('findPassword', { title: '비밀번호 찾기', error: genericError, notice: null, form });
    }

    const user = getUserByUsername.get(username);
    if (!user || !user.email || user.email !== email) {
      return res.status(404).render('findPassword', { title: '비밀번호 찾기', error: genericError, notice: null, form });
    }

    const tempPassword = generateTempPassword();
    const hash = await bcrypt.hash(tempPassword, BCRYPT_ROUNDS);
    updatePasswordByUserId.run(hash, user.id);

    const mailResult = await sendMail({
      to: user.email,
      subject: '[천둥장터] 임시 비밀번호 안내',
      text: `임시 비밀번호: ${tempPassword}\n\n로그인 후 마이페이지에서 반드시 비밀번호를 변경해 주세요.`
    });

    res.render('findPassword', {
      title: '비밀번호 찾기',
      error: null,
      notice: mailResult.sent ? { sent: true } : { sent: false, devPassword: tempPassword },
      form
    });
  } catch (err) {
    next(err);
  }
});

router.get('/login', redirectIfLoggedIn, (req, res) => {
  res.render('login', { title: '로그인', error: null, form: { username: '' } });
});

router.post('/login', redirectIfLoggedIn, authLimiter, async (req, res, next) => {
  try {
    const username = (req.body.username || '').trim();
    const { password } = req.body;
    const genericError = '아이디 또는 비밀번호가 올바르지 않습니다.';

    const user = getUserByUsername.get(username);
    if (!user) {
      // Still hash something to keep response timing similar whether or not the user exists.
      await bcrypt.compare(password || '', '$2b$12$invalidsaltinvalidsaltinvalidsalte');
      return res.status(401).render('login', { title: '로그인', error: genericError, form: { username } });
    }

    const ok = await bcrypt.compare(password || '', user.password_hash);
    if (!ok) {
      return res.status(401).render('login', { title: '로그인', error: genericError, form: { username } });
    }

    if (user.status === 'dormant') {
      return res.status(403).render('login', {
        title: '로그인',
        error: '신고 누적으로 휴면 처리된 계정입니다.',
        form: { username }
      });
    }
    if (isCurrentlySuspended(user)) {
      return res.status(403).render('login', {
        title: '로그인',
        error: suspensionMessage(user),
        form: { username }
      });
    }

    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = user.id;
      if (user.role === 'admin') {
        req.session.cookie.maxAge = ADMIN_SESSION_MAX_AGE;
      }
      const dest = req.session.returnTo || '/';
      delete req.session.returnTo;
      res.redirect(dest);
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
});

module.exports = router;
