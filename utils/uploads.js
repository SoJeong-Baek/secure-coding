const fs = require('fs');
const path = require('path');

function removeUploadedFile(imagePath) {
  if (!imagePath) return;
  const abs = path.join(__dirname, '..', 'public', imagePath);
  fs.unlink(abs, () => {});
}

module.exports = { removeUploadedFile };
