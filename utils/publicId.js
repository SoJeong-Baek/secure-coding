const crypto = require('crypto');

// 16 hex chars = 64 bits of entropy — enough that guessing/enumerating one
// isn't practical, while staying short enough for a URL. This is what
// user-facing URLs (/users/:publicId, /chat/dm/:publicId) use instead of the
// sequential numeric primary key, so browsing profiles can't be done by just
// incrementing a number. The numeric id stays the DB's real primary key for
// joins/FKs and for admin-only routes (those aren't reachable by regular
// users, so there's no enumeration concern there).
function generatePublicId() {
  return crypto.randomBytes(8).toString('hex');
}

module.exports = { generatePublicId };
