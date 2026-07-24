const express = require('express');
const db = require('../db/database');
const { requireLogin } = require('../middleware/auth');
const { addFavorite, removeFavorite, listMyFavorites, countFavorites } = require('../utils/favorites');
const { createNotification } = require('../utils/notifications');
const { notificationRoom } = require('../utils/chatRoom');

const router = express.Router();

const getLiveProduct = db.prepare('SELECT id, seller_id, name FROM products WHERE id = ? AND deleted_at IS NULL');

// The product page's 찜 button calls these via fetch (Accept: application/json)
// so it can update in place without a full page reload; a plain form POST
// (no JS) still works too and falls back to a redirect.
function wantsJson(req) {
  return (req.get('Accept') || '').includes('application/json');
}

router.post('/products/:id/favorite', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getLiveProduct.get(id);

  if (!product) {
    if (wantsJson(req)) return res.status(404).json({ error: '존재하지 않는 상품입니다.' });
    return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });
  }
  if (product.seller_id === req.user.id) {
    if (wantsJson(req)) return res.status(400).json({ error: '본인이 등록한 상품은 찜할 수 없습니다.' });
    req.session.flash = '본인이 등록한 상품은 찜할 수 없습니다.';
    return res.redirect(`/products/${id}`);
  }

  addFavorite(req.user.id, id);

  const notification = createNotification(
    product.seller_id,
    'favorite',
    `${req.user.display_name}님이 "${product.name}" 상품을 찜했습니다.`,
    `/products/${id}`
  );
  req.app.get('io').to(notificationRoom(product.seller_id)).emit('notification', notification);

  if (wantsJson(req)) return res.json({ favorited: true, count: countFavorites(id) });
  res.redirect(`/products/${id}`);
});

router.post('/products/:id/unfavorite', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  removeFavorite(req.user.id, id);
  if (wantsJson(req)) return res.json({ favorited: false, count: countFavorites(id) });
  res.redirect(`/products/${id}`);
});

router.get('/favorites', requireLogin, (req, res) => {
  const products = listMyFavorites(req.user.id);
  res.render('favorites', { title: '찜 목록', products });
});

module.exports = router;
