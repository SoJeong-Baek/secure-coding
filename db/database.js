const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { generatePublicId } = require('../utils/publicId');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

// DB_PATH override lets the test suite point at a disposable database file
// instead of the real development/production one.
const dbPath = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(dataDir, 'shop.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Lightweight migration: CREATE TABLE IF NOT EXISTS above won't add new columns
// to a database that already exists from before this column was introduced.
const messageColumns = db.prepare("PRAGMA table_info(messages)").all().map((c) => c.name);
if (!messageColumns.includes('product_id')) {
  db.exec('ALTER TABLE messages ADD COLUMN product_id INTEGER REFERENCES products(id) ON DELETE SET NULL');
}

const userColumns = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
if (!userColumns.includes('display_name')) {
  db.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.includes('role')) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin'))");
}
if (!userColumns.includes('suspended_until')) {
  db.exec('ALTER TABLE users ADD COLUMN suspended_until INTEGER');
}
if (!userColumns.includes('suspended_reason')) {
  db.exec('ALTER TABLE users ADD COLUMN suspended_reason TEXT');
}
if (!userColumns.includes('balance')) {
  db.exec('ALTER TABLE users ADD COLUMN balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)');
}
if (!userColumns.includes('email')) {
  // SQLite's ALTER TABLE ADD COLUMN can't carry a UNIQUE constraint directly —
  // add the plain column, then a unique index (NULLs don't collide in SQLite).
  db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)');
}
if (!userColumns.includes('name')) {
  db.exec("ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.includes('birth_date')) {
  db.exec("ALTER TABLE users ADD COLUMN birth_date TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.includes('public_id')) {
  db.exec('ALTER TABLE users ADD COLUMN public_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_id ON users(public_id)');
}
if (!userColumns.includes('password_changed_at')) {
  db.exec('ALTER TABLE users ADD COLUMN password_changed_at TEXT');
}
if (!userColumns.includes('default_recipient_name')) {
  db.exec("ALTER TABLE users ADD COLUMN default_recipient_name TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.includes('default_address')) {
  db.exec("ALTER TABLE users ADD COLUMN default_address TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.includes('default_address_detail')) {
  db.exec("ALTER TABLE users ADD COLUMN default_address_detail TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.includes('default_phone')) {
  db.exec("ALTER TABLE users ADD COLUMN default_phone TEXT NOT NULL DEFAULT ''");
}

const paymentColumns = db.prepare("PRAGMA table_info(payments)").all().map((c) => c.name);
if (!paymentColumns.includes('recipient_name')) {
  db.exec("ALTER TABLE payments ADD COLUMN recipient_name TEXT NOT NULL DEFAULT ''");
}
if (!paymentColumns.includes('shipping_address')) {
  db.exec("ALTER TABLE payments ADD COLUMN shipping_address TEXT NOT NULL DEFAULT ''");
}
if (!paymentColumns.includes('shipping_address_detail')) {
  db.exec("ALTER TABLE payments ADD COLUMN shipping_address_detail TEXT NOT NULL DEFAULT ''");
}
if (!paymentColumns.includes('phone')) {
  db.exec("ALTER TABLE payments ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
}
if (!paymentColumns.includes('buyer_message')) {
  db.exec("ALTER TABLE payments ADD COLUMN buyer_message TEXT NOT NULL DEFAULT ''");
}

// payments.status's CHECK constraint predates the 'cancelled' status (added
// when sellers gained the ability to decline a paid-but-unconfirmed sale —
// see routes/products.js POST /products/:id/decline-sale, 3.9 in README).
// SQLite has no ALTER TABLE ... ALTER CONSTRAINT, so widening a CHECK on an
// existing database needs the standard rebuild: rename the old table aside,
// let schema.sql's CREATE TABLE IF NOT EXISTS create a fresh one with the
// new constraint, copy every row across (ids preserved, so reviews.payment_id
// FKs still resolve), then drop the old table. Foreign key enforcement is
// paused for this one operation so the transient "payments doesn't exist yet"
// moment doesn't trip it. legacy_alter_table is also required: since SQLite
// 3.25, ALTER TABLE ... RENAME auto-rewrites *other* tables' FK text to
// follow the rename (reviews.payment_id's REFERENCES payments(id) would
// silently become REFERENCES payments_old_pre_cancelled(id)) — without this
// pragma, dropping the renamed-aside table at the end leaves reviews with a
// dangling FK to a table that no longer exists. (Found the hard way: this
// broke every `INSERT INTO reviews` on the dev DB until fixed.)
const paymentsTableDef = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'").get();
if (paymentsTableDef && !paymentsTableDef.sql.includes("'cancelled'")) {
  db.pragma('foreign_keys = OFF');
  db.pragma('legacy_alter_table = ON');
  db.exec('ALTER TABLE payments RENAME TO payments_old_pre_cancelled');
  db.exec(schema);
  db.exec(`
    INSERT INTO payments (
      id, order_id, buyer_id, seller_id, product_id, product_name, amount, status,
      toss_payment_key, recipient_name, shipping_address, shipping_address_detail,
      phone, buyer_message, created_at, updated_at
    )
    SELECT
      id, order_id, buyer_id, seller_id, product_id, product_name, amount, status,
      toss_payment_key, recipient_name, shipping_address, shipping_address_detail,
      phone, buyer_message, created_at, updated_at
    FROM payments_old_pre_cancelled
  `);
  db.exec('DROP TABLE payments_old_pre_cancelled');
  db.pragma('legacy_alter_table = OFF');
  db.pragma('foreign_keys = ON');
}

// Regular accounts just get a real timestamp backfilled (their own
// created_at — expiry isn't enforced for them anyway). Admin accounts are
// deliberately left NULL: middleware/auth.js's requireAdmin treats a NULL
// password_changed_at as "rotation overdue", so any admin whose current
// password predates this policy is forced to set a new (stronger) one on
// their next visit to an admin page, rather than being grandfathered in.
db.prepare(
  "UPDATE users SET password_changed_at = created_at WHERE password_changed_at IS NULL AND role != 'admin'"
).run();

// Every existing account predates public_id — give each one an opaque id so
// profile/DM links stop exposing the sequential numeric id immediately,
// without waiting for those users to do anything.
const usersNeedingPublicId = db.prepare('SELECT id FROM users WHERE public_id IS NULL').all();
if (usersNeedingPublicId.length) {
  const setPublicId = db.prepare('UPDATE users SET public_id = ? WHERE id = ?');
  const runPublicIdBackfill = db.transaction((rows) => {
    for (const row of rows) setPublicId.run(generatePublicId(), row.id);
  });
  runPublicIdBackfill(usersNeedingPublicId);
}

// Accounts created before "아이디 찾기" existed never gave us a real name/
// birth_date, so that feature can never work for them anyway — per product
// decision, backfill random placeholders (not blank) so the columns are
// always populated. New registrations always provide real values going
// forward (enforced in routes/auth.js), so this only ever touches legacy rows.
const usersNeedingIdentityBackfill = db.prepare(
  "SELECT id FROM users WHERE name = '' OR birth_date = ''"
).all();
if (usersNeedingIdentityBackfill.length) {
  const RANDOM_NAMES = ['김민준', '이서연', '박도윤', '최지우', '정하윤', '강은우', '조수아', '윤지호', '장서준', '임하은'];
  function randomBirthDate() {
    const year = 1975 + Math.floor(Math.random() * 30);
    const month = 1 + Math.floor(Math.random() * 12);
    const day = 1 + Math.floor(Math.random() * 28);
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const setIdentity = db.prepare('UPDATE users SET name = ?, birth_date = ? WHERE id = ?');
  const runIdentityBackfill = db.transaction((rows) => {
    for (const row of rows) {
      const name = RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
      setIdentity.run(name, randomBirthDate(), row.id);
    }
  });
  runIdentityBackfill(usersNeedingIdentityBackfill);
}

// Accounts created before display_name existed get their own username as a
// starting display name (least disruptive default — their public identity
// doesn't suddenly go blank) — editable from mypage any time afterward.
// Usernames are already unique, so this backfill can never create a
// display_name collision — safe to run before the UNIQUE index below.
db.prepare("UPDATE users SET display_name = username WHERE display_name = ''").run();
// display_name became UNIQUE after it already existed on some databases —
// same ALTER-TABLE-can't-add-a-constraint situation as email/public_id
// above, so it's a plain column plus a separate unique index instead.
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_display_name ON users(display_name)');

const productColumns = db.prepare("PRAGMA table_info(products)").all().map((c) => c.name);
if (!productColumns.includes('deleted_at')) {
  db.exec('ALTER TABLE products ADD COLUMN deleted_at TEXT');
}
if (!productColumns.includes('sold_at')) {
  db.exec('ALTER TABLE products ADD COLUMN sold_at TEXT');
}
if (!productColumns.includes('parcel_delivery')) {
  db.exec('ALTER TABLE products ADD COLUMN parcel_delivery INTEGER NOT NULL DEFAULT 0 CHECK (parcel_delivery IN (0, 1))');
}
if (!productColumns.includes('shipping_fee_included')) {
  db.exec('ALTER TABLE products ADD COLUMN shipping_fee_included INTEGER CHECK (shipping_fee_included IN (0, 1))');
}

// Backfill product_images for products that already had a single image_path
// before this table existed (or were inserted by db/seed.js, which writes
// image_path directly). Safe to run every startup: only touches products
// that don't have any product_images row yet.
const backfillProductImages = db.prepare(`
  SELECT id, image_path FROM products
  WHERE image_path IS NOT NULL AND id NOT IN (SELECT product_id FROM product_images)
`).all();
if (backfillProductImages.length) {
  const insertBackfillImage = db.prepare(
    'INSERT INTO product_images (product_id, image_path, position) VALUES (?, ?, 0)'
  );
  const runBackfill = db.transaction((rows) => {
    for (const row of rows) insertBackfillImage.run(row.id, row.image_path);
  });
  runBackfill(backfillProductImages);
}

module.exports = db;
