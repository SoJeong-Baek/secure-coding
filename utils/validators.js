// Same "allowed set isn't the same as required composition" fix as the
// password rule below: letters and digits must each appear at least once
// (underscore stays optional — it's punctuation, not a character class).
const USERNAME_RE = /^(?=.*[a-zA-Z])(?=.*[0-9])[a-zA-Z0-9_]{8,20}$/;
// Letters, digits, and a fixed set of common special characters — no spaces,
// no unicode confusables/control characters, no unbounded symbol set. The two
// lookaheads make letters and digits each mandatory (not just "allowed") —
// a password of only letters or only digits no longer passes.
const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*[0-9])[A-Za-z0-9!@#$%^&*_+=?-]{10,100}$/;
// Admin accounts hold far more blast radius than a regular account (see
// middleware/auth.js requireAdmin), so their password policy is stricter on
// every axis: longer minimum, and all four character classes mandatory
// (regular accounts only require letters+digits, symbols stay optional).
const ADMIN_PASSWORD_RE =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[!@#$%^&*_+=?-])[A-Za-z0-9!@#$%^&*_+=?-]{14,100}$/;
// Real name: Hangul/English letters and spaces only, no digits/symbols.
const NAME_RE = /^[가-힣a-zA-Z\s]{1,30}$/;
const BIRTH_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Deliberately simple/conservative (no unicode, no `+`-tag tricks) rather than
// a fully RFC-5322-correct pattern — this only gates form input, not mail delivery.
const EMAIL_RE = /^[A-Za-z0-9._%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
// Digits and hyphens only (010-1234-5678 style); covers mobile and landline lengths.
const PHONE_RE = /^[0-9-]{9,15}$/;

function isValidUsername(v) {
  return typeof v === 'string' && USERNAME_RE.test(v);
}

// Chosen public display name — the only real-world constraint is uniqueness
// (enforced separately: users.display_name's UNIQUE index, plus an explicit
// pre-check in routes/auth.js/routes/users.js for a friendly error instead
// of a raw constraint-violation crash). Deliberately no character-set
// restriction here — output is always escaped at render time (EJS `<%= %>`),
// so allowing any character doesn't reopen XSS, and every write goes through
// a parameterized statement, so it doesn't reopen SQL injection either. Just
// a length floor (must be non-empty) and a generous ceiling (avoid absurd
// input breaking layout) apply.
function isValidDisplayName(v) {
  return typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 30;
}

function isValidPassword(v) {
  return typeof v === 'string' && PASSWORD_RE.test(v);
}

function isValidAdminPassword(v) {
  return typeof v === 'string' && ADMIN_PASSWORD_RE.test(v);
}

function isValidBio(v) {
  return typeof v === 'string' && v.length <= 500;
}

function isValidProductName(v) {
  return typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 100;
}

function isValidPrice(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 100_000_000;
}

function isValidDescription(v) {
  return typeof v === 'string' && v.length <= 2000;
}

function isValidDeliveryOption(parcelDelivery, shippingFeeIncluded) {
  if (parcelDelivery !== '0' && parcelDelivery !== '1') return false;
  if (parcelDelivery === '1') return shippingFeeIncluded === '0' || shippingFeeIncluded === '1';
  return true;
}

function isValidRating(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5;
}

function isValidReviewComment(v) {
  return typeof v === 'string' && v.length <= 500;
}

function isValidName(v) {
  return typeof v === 'string' && NAME_RE.test(v.trim());
}

function isValidBirthDate(v) {
  if (typeof v !== 'string' || !BIRTH_DATE_RE.test(v)) return false;
  const [year, month, day] = v.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  const isRealDate = d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  if (!isRealDate) return false;
  const now = new Date();
  return year >= 1900 && d.getTime() <= now.getTime();
}

function isValidEmail(v) {
  return typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v);
}

function isValidReason(v) {
  return typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 500;
}

function isValidMessage(v) {
  return typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 1000;
}

// Delivery recipient isn't necessarily the account holder (buying as a gift,
// etc.) so this is its own function even though it shares NAME_RE with
// isValidName — the two are allowed to diverge later without coupling them.
function isValidRecipientName(v) {
  return typeof v === 'string' && NAME_RE.test(v.trim());
}

function isValidAddress(v) {
  return typeof v === 'string' && v.trim().length >= 5 && v.trim().length <= 200;
}

// Freehand 동/호수 등 상세 주소 — optional, unlike the searched base address.
function isValidAddressDetail(v) {
  return typeof v === 'string' && v.length <= 100;
}

function isValidPhone(v) {
  return typeof v === 'string' && PHONE_RE.test(v.trim());
}

// Optional free-text note to the seller — empty is fine, just capped like
// the other free-text fields (isValidReviewComment, isValidBio).
function isValidBuyerMessage(v) {
  return typeof v === 'string' && v.length <= 500;
}

module.exports = {
  isValidUsername,
  isValidDisplayName,
  isValidPassword,
  isValidAdminPassword,
  isValidBio,
  isValidProductName,
  isValidPrice,
  isValidDescription,
  isValidDeliveryOption,
  isValidRating,
  isValidReviewComment,
  isValidName,
  isValidBirthDate,
  isValidEmail,
  isValidReason,
  isValidMessage,
  isValidRecipientName,
  isValidAddress,
  isValidAddressDetail,
  isValidPhone,
  isValidBuyerMessage
};
