const session = require('express-session');
const db = require('./database');

// Minimal synchronous session store backed by the same better-sqlite3 database,
// so sessions survive server restarts without pulling in an extra (and, at the
// time of writing, vulnerable) sqlite3 driver just for session storage.
class SqliteSessionStore extends session.Store {
  constructor() {
    super();
    this.stmts = {
      get: db.prepare('SELECT sess, expires_at FROM sessions WHERE sid = ?'),
      set: db.prepare(`
        INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires_at = excluded.expires_at
      `),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      touch: db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?'),
      prune: db.prepare('DELETE FROM sessions WHERE expires_at < ?')
    };
    // Best-effort periodic cleanup of expired sessions.
    this.pruneInterval = setInterval(() => {
      try {
        this.stmts.prune.run(Date.now());
      } catch (_) {
        /* ignore */
      }
    }, 15 * 60 * 1000);
    this.pruneInterval.unref();
  }

  get(sid, cb) {
    try {
      const row = this.stmts.get.get(sid);
      if (!row) return cb(null, null);
      if (row.expires_at < Date.now()) {
        this.stmts.destroy.run(sid);
        return cb(null, null);
      }
      cb(null, JSON.parse(row.sess));
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sessData, cb) {
    try {
      const maxAge = sessData.cookie && sessData.cookie.maxAge ? sessData.cookie.maxAge : 24 * 60 * 60 * 1000;
      const expiresAt = Date.now() + maxAge;
      this.stmts.set.run(sid, JSON.stringify(sessData), expiresAt);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }

  destroy(sid, cb) {
    try {
      this.stmts.destroy.run(sid);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }

  touch(sid, sessData, cb) {
    try {
      const maxAge = sessData.cookie && sessData.cookie.maxAge ? sessData.cookie.maxAge : 24 * 60 * 60 * 1000;
      this.stmts.touch.run(Date.now() + maxAge, sid);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }
}

module.exports = SqliteSessionStore;
