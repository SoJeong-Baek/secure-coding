const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');
const MAX_IMAGES = 12;

const ALLOWED_MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    // Never trust the client-supplied filename (path traversal risk); generate our own.
    const ext = ALLOWED_MIME_TO_EXT[file.mimetype] || '.bin';
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`);
  }
});

function fileFilter(req, file, cb) {
  if (!ALLOWED_MIME_TO_EXT[file.mimetype]) {
    return cb(new Error('지원하지 않는 이미지 형식입니다 (jpg, png, webp, gif만 허용)'));
  }
  cb(null, true);
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB per file
    files: MAX_IMAGES
  }
});

// Multer's built-in errors (file too large, too many files) come back with
// English messages / multer-specific codes — map them to the same Korean
// error strings the rest of the form validation uses.
function formatUploadError(err) {
  if (!err) return null;
  if (err.code === 'LIMIT_FILE_SIZE') return '이미지 파일은 개당 5MB 이하만 업로드할 수 있습니다.';
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
    return `사진은 최대 ${MAX_IMAGES}장까지 업로드할 수 있습니다.`;
  }
  return err.message || '이미지 업로드에 실패했습니다.';
}

module.exports = upload;
module.exports.MAX_IMAGES = MAX_IMAGES;
module.exports.formatUploadError = formatUploadError;
