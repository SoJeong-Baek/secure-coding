const crypto = require('crypto');

function verifyToken(req, submitted) {
  const expected = req.session && req.session.csrfToken;
  if (!expected || typeof submitted !== 'string') return false;
  if (submitted.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(submitted), Buffer.from(expected));
}

function rejectInvalidToken(res) {
  return res.status(403).render('error', {
    title: '요청이 거부되었습니다',
    message: '보안 토큰이 유효하지 않습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.'
  });
}

// Minimal synchronizer-token CSRF protection: a per-session token is generated,
// exposed to templates as `csrfToken`, and every state-changing request must
// echo it back via a hidden form field (_csrf) or an X-CSRF-Token header.
//
// multipart/form-data requests (file uploads) are exempted here because this
// middleware runs before multer parses the body, so req.body._csrf is not yet
// available. Those routes must call verifyToken(req, req.body._csrf) themselves
// once multer has run — see routes/products.js.
function csrfProtection(req, res, next) {
  if (!req.session) return next();

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) return next();
  if (req.is('multipart/form-data')) return next();

  const submitted = (req.body && req.body._csrf) || req.get('X-CSRF-Token');
  if (verifyToken(req, submitted)) return next();

  return rejectInvalidToken(res);
}

module.exports = csrfProtection;
module.exports.verifyToken = verifyToken;
module.exports.rejectInvalidToken = rejectInvalidToken;
