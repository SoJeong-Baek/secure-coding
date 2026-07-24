-- Tiny Second-hand Shopping Platform schema
-- All FKs enforced (PRAGMA foreign_keys=ON is set in db/database.js)

CREATE TABLE IF NOT EXISTS users (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Opaque, unguessable id used in user-facing URLs (/users/:publicId,
  -- /chat/dm/:publicId) instead of the sequential `id` above, so profiles
  -- can't be browsed by incrementing a number. `id` stays the real FK/PK
  -- everywhere internally (reports, payments, messages, ...).
  public_id         TEXT UNIQUE,
  username          TEXT NOT NULL UNIQUE,
  -- What other users actually see instead of `username` everywhere in the UI
  -- (chat, product seller name, reviews, profile page, ...) — `username` is
  -- login-credential information and shouldn't double as a public identity.
  -- UNIQUE (no two accounts may share one) but otherwise unrestricted in
  -- format — any character/length is fine since output is always escaped at
  -- render time (EJS `<%= %>`) regardless of what's stored, so relaxing the
  -- character set here doesn't reopen an XSS/injection risk. Freely editable
  -- from mypage, unlike `username`. Admin screens still show the real
  -- `username` for moderation.
  display_name      TEXT NOT NULL DEFAULT '' UNIQUE,
  password_hash     TEXT NOT NULL,
  bio               TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','dormant')),
  role              TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  report_count      INTEGER NOT NULL DEFAULT 0,
  suspended_until   INTEGER,
  suspended_reason  TEXT,
  balance           INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  -- name/birth_date power "아이디 찾기" (find-id-by-identity); email powers
  -- "비밀번호 찾기" (password reset email). email is nullable (older accounts
  -- predating this feature have none) but unique when set; name/birth_date
  -- are NOT NULL — see db/database.js for how pre-existing rows get backfilled.
  email             TEXT UNIQUE,
  name              TEXT NOT NULL DEFAULT '',
  birth_date        TEXT NOT NULL DEFAULT '',
  -- When the current password was set. Regular accounts just record it;
  -- admin accounts are additionally forced to rotate once this gets too old
  -- (middleware/auth.js requireAdmin) — see config.adminPasswordMaxAgeDays.
  -- Nullable on purpose: promoting an existing account to admin resets this
  -- to NULL to force an immediate rotation (db/createAdmin.js), since that
  -- account's password was never checked against the stricter admin policy.
  password_changed_at TEXT DEFAULT (datetime('now')),
  -- Optional saved shipping info, reused to pre-fill the checkout form
  -- (routes/payments.js GET /products/:id/buy) so a buyer doesn't retype it
  -- every order. Editable from mypage or via a "기본 배송지로 저장" checkbox
  -- at checkout time. Never used directly for a payment record — each order
  -- snapshots its own recipient_name/shipping_address/phone on `payments`
  -- (see below) so a later default-address edit can't rewrite past orders.
  default_recipient_name TEXT NOT NULL DEFAULT '',
  -- default_address holds only the searched (우편번호+도로명주소) part;
  -- default_address_detail holds the freehand 동/호수 etc. Kept as two columns
  -- (not one concatenated string) so the address-search box can stay separate
  -- from the freehand detail box in the UI without guessing where to split a
  -- merged string back apart.
  default_address        TEXT NOT NULL DEFAULT '',
  default_address_detail TEXT NOT NULL DEFAULT '',
  default_phone          TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  price         INTEGER NOT NULL CHECK (price >= 0),
  description   TEXT NOT NULL DEFAULT '',
  image_path    TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked')),
  report_count  INTEGER NOT NULL DEFAULT 0,
  deleted_at    TEXT,
  sold_at       TEXT,
  -- shipping_fee_included is only meaningful when parcel_delivery = 1; NULL otherwise.
  parcel_delivery        INTEGER NOT NULL DEFAULT 0 CHECK (parcel_delivery IN (0, 1)),
  shipping_fee_included  INTEGER CHECK (shipping_fee_included IN (0, 1)),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Product photos. products.image_path is kept in sync as a denormalized
-- "cover" (first) image so listing queries (home/favorites/seller pages)
-- can keep doing a plain SELECT without a join. This table holds the full
-- ordered set shown on the product detail/edit pages.
CREATE TABLE IF NOT EXISTS product_images (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  image_path  TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id, position);

CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type   TEXT NOT NULL CHECK (target_type IN ('user','product')),
  target_id     INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (reporter_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  room          TEXT NOT NULL,
  sender_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content       TEXT NOT NULL,
  product_id    INTEGER REFERENCES products(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room, id);

-- Per-user "how far into this DM room have I read" marker, updated whenever
-- the user opens that /chat/dm/:publicId thread (routes/chat.js). This is
-- the durable source of truth for the header chat icon's alert state — the
-- live Socket.IO 'chat:new' push (sockets/chat.js) is a best-effort instant
-- upgrade on top of it for a tab that's open right now, not the only source:
-- a page load always recomputes correctly even if that live event was missed
-- (tab was closed, socket briefly disconnected, etc). Global chat has no
-- per-recipient concept so it isn't tracked here.
CREATE TABLE IF NOT EXISTS chat_reads (
  user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room                  TEXT NOT NULL,
  last_read_message_id  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, room)
);

-- express-session store (custom SQLite session store, see db/sessionStore.js)
CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT PRIMARY KEY,
  sess       TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Audit trail of every admin action (who did what, to what, when).
CREATE TABLE IF NOT EXISTS admin_actions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('user','product')),
  target_id   INTEGER,
  detail      TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_admin_actions_created ON admin_actions(id DESC);

-- One row per purchase attempt. amount is always taken from products.price at
-- checkout time (never trusted from the client), and status only moves from
-- 'pending' to 'paid'/'failed' after the Toss Payments confirm API call
-- succeeds server-to-server — never on the strength of the browser redirect alone.
-- 'cancelled' is a fourth, later addition: the seller can decline a paid-but-
-- unconfirmed order (POST /products/:id/decline-sale) instead of confirming
-- it, which reverses the balance credit and frees the listing back up for
-- anyone to buy (see routes/products.js and 3.9 in README).
CREATE TABLE IF NOT EXISTS payments (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id          TEXT NOT NULL UNIQUE,
  buyer_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id        INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name      TEXT NOT NULL,
  amount            INTEGER NOT NULL CHECK (amount > 0),
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','cancelled')),
  toss_payment_key  TEXT,
  -- Snapshot of the shipping info the buyer entered for *this* order — never
  -- read back from users.default_* after the fact, so editing the saved
  -- default later doesn't rewrite where a past order says it was shipped.
  recipient_name    TEXT NOT NULL DEFAULT '',
  -- Same base/detail split as users.default_address above.
  shipping_address         TEXT NOT NULL DEFAULT '',
  shipping_address_detail  TEXT NOT NULL DEFAULT '',
  phone             TEXT NOT NULL DEFAULT '',
  buyer_message     TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_buyer ON payments(buyer_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_payments_seller ON payments(seller_id, id DESC);

-- Seller reviews. Tied 1:1 to a *paid* payment (payment_id is UNIQUE) so only
-- someone who actually completed a purchase from that seller can leave one,
-- and only once per transaction — this is enforced server-side in
-- routes/payments.js, not just by this constraint.
CREATE TABLE IF NOT EXISTS reviews (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id    INTEGER NOT NULL UNIQUE REFERENCES payments(id) ON DELETE CASCADE,
  reviewer_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment       TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews_seller ON reviews(seller_id, id DESC);

CREATE TABLE IF NOT EXISTS favorites (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id, id DESC);

-- In-app notifications (e.g. "your item sold"). Real-time delivery is a
-- best-effort Socket.IO push on top of this — this table is the source of
-- truth so a notification still shows up next login if the user was offline.
CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  message     TEXT NOT NULL,
  link        TEXT,
  is_read     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id DESC);
