const db = require('../db/database');

const addFavoriteStmt = db.prepare(
  'INSERT OR IGNORE INTO favorites (user_id, product_id) VALUES (?, ?)'
);
const removeFavoriteStmt = db.prepare('DELETE FROM favorites WHERE user_id = ? AND product_id = ?');
const isFavoritedStmt = db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND product_id = ?');
const countFavoritesStmt = db.prepare('SELECT COUNT(*) AS c FROM favorites WHERE product_id = ?');
const listFavoritedIdsStmt = db.prepare('SELECT product_id FROM favorites WHERE user_id = ?');
const listMyFavoritesStmt = db.prepare(`
  SELECT products.id, products.name, products.image_path, products.price, products.sold_at,
         EXISTS(SELECT 1 FROM payments WHERE payments.product_id = products.id AND payments.status = 'paid')
           AS is_pending_confirmation,
         favorites.created_at AS favorited_at
  FROM favorites
  JOIN products ON products.id = favorites.product_id
  WHERE favorites.user_id = ?
    AND products.deleted_at IS NULL
    AND products.status = 'active'
  ORDER BY favorites.id DESC
`);

function addFavorite(userId, productId) {
  addFavoriteStmt.run(userId, productId);
}

function removeFavorite(userId, productId) {
  removeFavoriteStmt.run(userId, productId);
}

function isFavorited(userId, productId) {
  return !!isFavoritedStmt.get(userId, productId);
}

function countFavorites(productId) {
  return countFavoritesStmt.get(productId).c;
}

function listMyFavorites(userId) {
  return listMyFavoritesStmt.all(userId);
}

// A Set of product ids the user has favorited — cheap membership checks
// (product-card.has(id)) when rendering a grid instead of one query per card.
function listFavoritedProductIds(userId) {
  return new Set(listFavoritedIdsStmt.all(userId).map((row) => row.product_id));
}

module.exports = {
  addFavorite,
  removeFavorite,
  isFavorited,
  countFavorites,
  listMyFavorites,
  listFavoritedProductIds
};
