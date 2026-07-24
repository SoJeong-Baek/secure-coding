const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isValidUsername,
  isValidDisplayName,
  isValidPassword,
  isValidAdminPassword,
  isValidPrice,
  isValidProductName,
  isValidReason,
  isValidRecipientName,
  isValidAddress,
  isValidAddressDetail,
  isValidPhone,
  isValidBuyerMessage
} = require('../utils/validators');

test('isValidUsername accepts 8-20 alphanumeric/underscore, rejects the rest', () => {
  assert.equal(isValidUsername('abcdefg1'), true); // exactly 8, letters+digit
  assert.equal(isValidUsername('user_1234'), true);
  assert.equal(isValidUsername('short1'), false); // too short (6 chars)
  assert.equal(isValidUsername('a'.repeat(20) + '1'), false); // too long (21 chars)
  assert.equal(isValidUsername('bad username1'), false); // space
  assert.equal(isValidUsername("'; DROP TABLE users;--"), false);
});

test('isValidDisplayName has no character-set restriction (uniqueness is enforced separately), just a 1-30 char length range', () => {
  assert.equal(isValidDisplayName('철수'), true);
  assert.equal(isValidDisplayName('Steve 2'), true);
  assert.equal(isValidDisplayName('a'), true); // 1 char is enough — no minimum-composition rule like username/password
  assert.equal(isValidDisplayName('bad_name'), true); // underscores (and any other character) are fine, unlike username
  assert.equal(isValidDisplayName('!@# 😀 emoji-ok'), true); // symbols/emoji are fine too — safe because output is always escaped at render time
  assert.equal(isValidDisplayName('a'.repeat(30)), true); // exactly at the max
  assert.equal(isValidDisplayName('a'.repeat(31)), false); // over the max
  assert.equal(isValidDisplayName(''), false);
  assert.equal(isValidDisplayName('  '), false); // whitespace-only trims to nothing
});

test('isValidUsername requires at least one letter and one digit, not just an allowed charset', () => {
  assert.equal(isValidUsername('abcdefgh'), false); // letters only, no digit
  assert.equal(isValidUsername('12345678'), false); // digits only, no letter
  assert.equal(isValidUsername('________'), false); // underscores only
  assert.equal(isValidUsername('abcdefg1'), true); // letters + one digit satisfies both
});

test('isValidPassword enforces a 10-100 character length within the allowed charset', () => {
  assert.equal(isValidPassword('short1'), false); // too short
  assert.equal(isValidPassword('longenough1'), true); // 11 chars, letters+digits
  assert.equal(isValidPassword('a'.repeat(101) + '1'), false); // too long
  assert.equal(isValidPassword('a'.repeat(9) + '1'), true); // exactly at the minimum, with a digit
});

test('isValidPassword allows letters, digits, and the approved special characters, rejects the rest', () => {
  assert.equal(isValidPassword('Sup3r!Secret'), true);
  assert.equal(isValidPassword('Sup3r_Secret-Key?'), true);
  assert.equal(isValidPassword('has a space1'), false); // space not allowed
  assert.equal(isValidPassword('한글비밀번호1234'), false); // non-ASCII not allowed (10 chars long, so charset — not length — is what fails)
  assert.equal(isValidPassword('unicode​zerowidth1'), false); // zero-width space not allowed
});

test('isValidAdminPassword is stricter than isValidPassword: 14+ chars and all four character classes required', () => {
  assert.equal(isValidAdminPassword('Sup3r!Secret'), false); // meets isValidPassword but only 12 chars
  assert.equal(isValidAdminPassword('Sup3r!SecretXY'), true); // 14 chars, has lower/upper/digit/symbol
  assert.equal(isValidAdminPassword('sup3r!secretxy'), false); // no uppercase
  assert.equal(isValidAdminPassword('SUP3R!SECRETXY'), false); // no lowercase
  assert.equal(isValidAdminPassword('Supersecretxyz!'), false); // no digit
  assert.equal(isValidAdminPassword('Sup3rSecretxyza'), false); // no symbol
  // anything that passes the admin policy must also pass the regular one (strict superset)
  assert.equal(isValidPassword('Sup3r!SecretXY'), true);
});

test('isValidPassword requires at least one letter and one digit, not just an allowed charset', () => {
  assert.equal(isValidPassword('a'.repeat(10)), false); // letters only, no digit
  assert.equal(isValidPassword('1'.repeat(10)), false); // digits only, no letter
  assert.equal(isValidPassword('!@#$%^&*_+'), false); // symbols only, no letter or digit
  assert.equal(isValidPassword('abcdefghi1'), true); // letters + one digit satisfies both
});

test('isValidPrice only accepts non-negative integers within range', () => {
  assert.equal(isValidPrice('1000'), true);
  assert.equal(isValidPrice('0'), true);
  assert.equal(isValidPrice('-5'), false);
  assert.equal(isValidPrice('12.5'), false);
  assert.equal(isValidPrice('not-a-number'), false);
  assert.equal(isValidPrice('100000001'), false);
});

test('isValidProductName rejects empty/whitespace-only and overly long names', () => {
  assert.equal(isValidProductName('Chair'), true);
  assert.equal(isValidProductName(''), false);
  assert.equal(isValidProductName('   '), false);
  assert.equal(isValidProductName('a'.repeat(101)), false);
});

test('isValidReason requires non-empty text up to 500 chars', () => {
  assert.equal(isValidReason('spam'), true);
  assert.equal(isValidReason(''), false);
  assert.equal(isValidReason('a'.repeat(501)), false);
});

test('isValidRecipientName mirrors isValidName: Hangul/English + spaces, 1-30 chars', () => {
  assert.equal(isValidRecipientName('홍길동'), true);
  assert.equal(isValidRecipientName('Jane Doe'), true);
  assert.equal(isValidRecipientName(''), false);
  assert.equal(isValidRecipientName('홍길동123'), false); // digits not allowed in a name
  assert.equal(isValidRecipientName('a'.repeat(31)), false);
});

test('isValidAddress requires 5-200 characters of free text', () => {
  assert.equal(isValidAddress('서울특별시 강남구 테헤란로 123'), true);
  assert.equal(isValidAddress('짧음'), false); // under 5 chars
  assert.equal(isValidAddress('  '), false); // whitespace-only trims to nothing
  assert.equal(isValidAddress('a'.repeat(201)), false);
});

test('isValidAddressDetail is optional free text capped at 100 chars', () => {
  assert.equal(isValidAddressDetail(''), true); // detail is optional
  assert.equal(isValidAddressDetail('101동 202호'), true);
  assert.equal(isValidAddressDetail('a'.repeat(101)), false);
});

test('isValidPhone accepts digits and hyphens, 9-15 chars', () => {
  assert.equal(isValidPhone('010-1234-5678'), true);
  assert.equal(isValidPhone('01012345678'), true);
  assert.equal(isValidPhone('123'), false); // too short
  assert.equal(isValidPhone('010-1234-5678 ext.1'), false); // letters/spaces not allowed
});

test('isValidBuyerMessage is optional free text capped at 500 chars', () => {
  assert.equal(isValidBuyerMessage(''), true);
  assert.equal(isValidBuyerMessage('문 앞에 놔주세요'), true);
  assert.equal(isValidBuyerMessage('a'.repeat(501)), false);
});
