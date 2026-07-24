// Creates an admin account, or promotes an existing account to admin.
// Admin accounts are intentionally NOT creatable through the public /register
// form (role is never read from request input there) — this script is the
// only way to mint one, so it has to be run with direct access to the server.
//
// Usage:
//   npm run create-admin -- <username> <password>
//   npm run create-admin -- <username>          (promotes an existing user; password ignored)
const bcrypt = require('bcrypt');
const db = require('./database');
const { isValidUsername, isValidAdminPassword } = require('../utils/validators');

const BCRYPT_ROUNDS = 12;

const getUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
// display_name is UNIQUE — reuse the username as the starting value (same as
// db/seed.js and the legacy-account backfill in db/database.js).
const insertAdmin = db.prepare(`
  INSERT INTO users (username, display_name, password_hash, bio, role, password_changed_at)
  VALUES (?, ?, ?, '', 'admin', datetime('now'))
`);
// Promoting an existing regular-account password never went through the
// stricter admin policy, so password_changed_at is reset to NULL here —
// requireAdmin treats that as overdue and forces a compliant rotation on
// their first admin page visit (utils/adminPasswordPolicy.js).
const promoteToAdmin = db.prepare("UPDATE users SET role = 'admin', password_changed_at = NULL WHERE id = ?");

async function main() {
  const [username, password] = process.argv.slice(2);

  if (!username) {
    console.error('사용법: npm run create-admin -- <username> [password]');
    process.exit(1);
  }
  if (!isValidUsername(username)) {
    console.error('아이디는 영문과 숫자를 각각 1자 이상 포함해 8~20자여야 합니다. (밑줄 _ 도 사용 가능)');
    process.exit(1);
  }

  const existing = getUserByUsername.get(username);
  if (existing) {
    if (existing.role === 'admin') {
      console.log(`${username}은(는) 이미 관리자입니다.`);
      return;
    }
    promoteToAdmin.run(existing.id);
    console.log(`${username} 계정을 관리자로 승격했습니다.`);
    return;
  }

  if (!password) {
    console.error('신규 계정을 만들려면 비밀번호를 입력해야 합니다: npm run create-admin -- <username> <password>');
    process.exit(1);
  }
  if (!isValidAdminPassword(password)) {
    console.error('관리자 비밀번호는 대문자·소문자·숫자·특수문자(!@#$%^&*_+=?-)를 모두 포함해 14~100자여야 합니다.');
    process.exit(1);
  }

  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  insertAdmin.run(username, username, hash);
  console.log(`관리자 계정 ${username}을(를) 생성했습니다.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
