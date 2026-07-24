const db = require('../db/database');

const listByProduct = db.prepare(
  'SELECT id, image_path, position FROM product_images WHERE product_id = ? ORDER BY position ASC, id ASC'
);
const insertImage = db.prepare(
  'INSERT INTO product_images (product_id, image_path, position) VALUES (?, ?, ?)'
);
const deleteImage = db.prepare('DELETE FROM product_images WHERE id = ? AND product_id = ?');
const getImageById = db.prepare('SELECT * FROM product_images WHERE id = ? AND product_id = ?');
const setPositionStmt = db.prepare('UPDATE product_images SET position = ? WHERE id = ? AND product_id = ?');
const countByProductStmt = db.prepare('SELECT COUNT(*) AS n FROM product_images WHERE product_id = ?');
const maxPositionStmt = db.prepare(
  'SELECT COALESCE(MAX(position), -1) AS maxPos FROM product_images WHERE product_id = ?'
);

function getProductImages(productId) {
  return listByProduct.all(productId);
}

function getProductImage(imageId, productId) {
  return getImageById.get(imageId, productId);
}

function countProductImages(productId) {
  return countByProductStmt.get(productId).n;
}

// Appends filePaths after whatever images already exist, preserving order.
function addProductImages(productId, filePaths) {
  let pos = maxPositionStmt.get(productId).maxPos + 1;
  for (const filePath of filePaths) {
    insertImage.run(productId, filePath, pos);
    pos += 1;
  }
}

function insertProductImageAt(productId, filePath, position) {
  insertImage.run(productId, filePath, position);
}

function setProductImagePosition(imageId, productId, position) {
  setPositionStmt.run(position, imageId, productId);
}

// Deletes an image row iff it belongs to productId. Returns the deleted row
// (so the caller can unlink the file) or null if it didn't exist/didn't belong.
function removeProductImage(imageId, productId) {
  const row = getImageById.get(imageId, productId);
  if (!row) return null;
  deleteImage.run(imageId, productId);
  return row;
}

module.exports = {
  getProductImages,
  getProductImage,
  countProductImages,
  addProductImages,
  insertProductImageAt,
  setProductImagePosition,
  removeProductImage
};
