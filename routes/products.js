const express = require('express');
const db = require('../db/database');
const { requireLogin } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { MAX_IMAGES, formatUploadError } = upload;
const { verifyToken: verifyCsrfToken, rejectInvalidToken } = require('../middleware/csrf');
const {
  isValidProductName,
  isValidPrice,
  isValidDescription,
  isValidDeliveryOption,
  isValidReason
} = require('../utils/validators');
const { fileReport } = require('../utils/moderation');
const { removeUploadedFile } = require('../utils/uploads');
const { isFavorited, countFavorites, listFavoritedProductIds } = require('../utils/favorites');
const { createNotification } = require('../utils/notifications');
const { notificationRoom } = require('../utils/chatRoom');
const {
  getProductImages,
  addProductImages,
  insertProductImageAt,
  setProductImagePosition,
  removeProductImage
} = require('../utils/productImages');
const { getSellerRatingStats } = require('../utils/reviews');

const router = express.Router();

// is_pending_confirmation: true when a payment already cleared for this
// listing but the seller hasn't confirmed the sale yet (routes/products.js
// POST /products/:id/confirm-sale) — shown as "거래중" so browsing buyers
// know not to bother (a second purchase is blocked server-side either way,
// see routes/payments.js getPendingPaidPayment).
const PENDING_CONFIRMATION_EXISTS = `
  EXISTS(SELECT 1 FROM payments WHERE payments.product_id = products.id AND payments.status = 'paid')
`;
const listActive = db.prepare(`
  SELECT products.id, products.name, products.image_path, products.sold_at, products.seller_id,
         ${PENDING_CONFIRMATION_EXISTS} AS is_pending_confirmation
  FROM products
  WHERE products.status = 'active' AND products.deleted_at IS NULL
  ORDER BY products.created_at DESC
`);
const searchActive = db.prepare(`
  SELECT products.id, products.name, products.image_path, products.sold_at, products.seller_id,
         ${PENDING_CONFIRMATION_EXISTS} AS is_pending_confirmation
  FROM products
  WHERE products.status = 'active' AND products.deleted_at IS NULL AND products.name LIKE '%' || ? || '%'
  ORDER BY products.created_at DESC
`);
const getProductWithSeller = db.prepare(`
  SELECT products.*, users.display_name AS seller_name, users.public_id AS seller_public_id
  FROM products JOIN users ON users.id = products.seller_id
  WHERE products.id = ? AND products.deleted_at IS NULL
`);
// Live (not soft-deleted) products only — used for ownership/edit/report checks.
const getProductById = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL');
const listMine = db.prepare(
  'SELECT * FROM products WHERE seller_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'
);
const insertProduct = db.prepare(`
  INSERT INTO products (seller_id, name, price, description, image_path, parcel_delivery, shipping_fee_included)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const updateProductStmt = db.prepare(`
  UPDATE products SET name = ?, price = ?, description = ?, parcel_delivery = ?, shipping_fee_included = ? WHERE id = ?
`);
const updateProductImage = db.prepare('UPDATE products SET image_path = ? WHERE id = ?');
// Deletes are soft: the row (and its uploaded image) stays on disk so an
// admin can restore it from the trash view. Only a "영구 삭제" from the
// trash actually removes the row and the file.
const softDeleteProduct = db.prepare("UPDATE products SET deleted_at = datetime('now') WHERE id = ?");
// Whether this product has a paid-but-unconfirmed order — the seller sees a
// banner on the product page prompting them to mark it sold (routes/products.js
// POST /products/:id/confirm-sale) rather than that happening automatically
// the instant payment clears (routes/payments.js).
const getPendingPaidPayment = db.prepare(
  "SELECT * FROM payments WHERE product_id = ? AND status = 'paid' ORDER BY id DESC LIMIT 1"
);
const confirmProductSold = db.prepare("UPDATE products SET sold_at = datetime('now'), deleted_at = datetime('now') WHERE id = ?");
const markPaymentCancelled = db.prepare("UPDATE payments SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?");
// Reverses the balance credit that happened automatically when the payment
// was confirmed (routes/payments.js applyPaidOutcome) — balance only ever
// goes up elsewhere in this app, so this specific amount is always still
// there to take back; users.balance's own CHECK (balance >= 0) is the backstop.
const debitBalance = db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?');
// Declining a sale un-does the payment's effect on the seller's balance and
// frees the listing back up in the same all-or-nothing step.
const declineSale = db.transaction((payment) => {
  markPaymentCancelled.run(payment.id);
  debitBalance.run(payment.amount, payment.seller_id);
});

// Home: list of active products, names only (per spec) — click through for detail.
// Optional ?q= filters by name (substring match, still parameterized).
router.get('/', requireLogin, (req, res) => {
  const q = (req.query.q || '').toString().trim().slice(0, 100);
  const products = q ? searchActive.all(q) : listActive.all();
  res.render('index', { title: '홈', products, q, favoritedIds: listFavoritedProductIds(req.user.id) });
});

router.get('/products/new', requireLogin, (req, res) => {
  res.render('products/new', {
    title: '상품 등록',
    error: null,
    form: { name: '', price: '', description: '', parcelDelivery: '0', shippingFeeIncluded: '' },
    maxImages: MAX_IMAGES
  });
});

router.post('/products', requireLogin, (req, res, next) => {
  upload.array('images', MAX_IMAGES)(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).render('products/new', {
        title: '상품 등록',
        error: formatUploadError(uploadErr),
        form: req.body,
        maxImages: MAX_IMAGES
      });
    }
    const files = req.files || [];
    if (!verifyCsrfToken(req, req.body._csrf)) {
      files.forEach((file) => removeUploadedFile(`/uploads/${file.filename}`));
      return rejectInvalidToken(res);
    }

    const { name, price, description } = req.body;
    const parcelDelivery = req.body.parcelDelivery === '1' ? '1' : '0';
    const shippingFeeIncluded = req.body.shippingFeeIncluded;
    if (
      !isValidProductName(name) ||
      !isValidPrice(price) ||
      !isValidDescription(description || '') ||
      !isValidDeliveryOption(parcelDelivery, shippingFeeIncluded)
    ) {
      files.forEach((file) => removeUploadedFile(`/uploads/${file.filename}`));
      return res.status(400).render('products/new', {
        title: '상품 등록',
        error: '입력값을 확인해 주세요. (상품명 1~100자, 가격 0 이상 정수, 설명 2000자 이하, 택배 거래 시 배송비 포함 여부 선택)',
        form: { name, price, description, parcelDelivery, shippingFeeIncluded },
        maxImages: MAX_IMAGES
      });
    }

    const imagePaths = files.map((file) => `/uploads/${file.filename}`);
    const coverImagePath = imagePaths[0] || null;
    const parcelDeliveryValue = parcelDelivery === '1' ? 1 : 0;
    const shippingFeeIncludedValue = parcelDeliveryValue === 1 ? Number(shippingFeeIncluded) : null;
    const info = insertProduct.run(
      req.user.id,
      name.trim(),
      Number(price),
      description || '',
      coverImagePath,
      parcelDeliveryValue,
      shippingFeeIncludedValue
    );
    if (imagePaths.length) addProductImages(info.lastInsertRowid, imagePaths);
    res.redirect(`/products/${info.lastInsertRowid}`);
  });
});

router.get('/products/mine', requireLogin, (req, res) => {
  const products = listMine.all(req.user.id);
  res.render('products/mine', { title: '내 상품 관리', products });
});

router.get('/products/:id/edit', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductById.get(id);
  if (!product) return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });
  if (product.seller_id !== req.user.id) {
    return res.status(403).render('error', { title: '권한 없음', message: '본인이 등록한 상품만 수정할 수 있습니다.' });
  }
  const images = getProductImages(id);
  res.render('products/edit', { title: '상품 수정', error: null, product, images, maxImages: MAX_IMAGES });
});

router.post('/products/:id', requireLogin, (req, res, next) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductById.get(id);
  if (!product) return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });
  if (product.seller_id !== req.user.id) {
    return res.status(403).render('error', { title: '권한 없음', message: '본인이 등록한 상품만 수정할 수 있습니다.' });
  }

  upload.array('images', MAX_IMAGES)(req, res, (uploadErr) => {
    const images = getProductImages(id);
    if (uploadErr) {
      return res.status(400).render('products/edit', {
        title: '상품 수정',
        error: formatUploadError(uploadErr),
        product,
        images,
        maxImages: MAX_IMAGES
      });
    }
    const files = req.files || [];
    if (!verifyCsrfToken(req, req.body._csrf)) {
      files.forEach((file) => removeUploadedFile(`/uploads/${file.filename}`));
      return rejectInvalidToken(res);
    }

    const { name, price, description } = req.body;
    const parcelDelivery = req.body.parcelDelivery === '1' ? '1' : '0';
    const shippingFeeIncluded = req.body.shippingFeeIncluded;
    if (
      !isValidProductName(name) ||
      !isValidPrice(price) ||
      !isValidDescription(description || '') ||
      !isValidDeliveryOption(parcelDelivery, shippingFeeIncluded)
    ) {
      files.forEach((file) => removeUploadedFile(`/uploads/${file.filename}`));
      return res.status(400).render('products/edit', {
        title: '상품 수정',
        error: '입력값을 확인해 주세요. (상품명 1~100자, 가격 0 이상 정수, 설명 2000자 이하, 택배 거래 시 배송비 포함 여부 선택)',
        product: {
          ...product,
          name,
          price,
          description,
          parcel_delivery: parcelDelivery === '1' ? 1 : 0,
          shipping_fee_included: shippingFeeIncluded === '1' ? 1 : shippingFeeIncluded === '0' ? 0 : null
        },
        images,
        maxImages: MAX_IMAGES
      });
    }

    // The image gallery on the edit page is client-rendered (previews, drag-to-reorder,
    // "대표 사진" cover pick, per-image remove). It reports its final desired state as
    // a token list in `imageOrder`: "e<id>" keeps an existing product_images row at
    // that position, and "n" consumes the next file from this same request's uploads,
    // in the order the browser attached them. Position 0 becomes the product's cover.
    // If the field is somehow missing (JS never ran), fall back to "keep everything
    // that's already there, appended in its current order" so the form still degrades
    // gracefully instead of wiping the gallery.
    const hasImageOrder = typeof req.body.imageOrder === 'string';
    const tokens = hasImageOrder
      ? req.body.imageOrder.split(',').map((t) => t.trim()).filter(Boolean)
      : images.map((img) => `e${img.id}`);

    const existingById = new Map(images.map((img) => [img.id, img]));
    const validKeepCount = tokens.filter((t) => t.startsWith('e') && existingById.has(parseInt(t.slice(1), 10))).length;
    const finalCount = validKeepCount + files.length;
    if (finalCount > MAX_IMAGES) {
      files.forEach((file) => removeUploadedFile(`/uploads/${file.filename}`));
      return res.status(400).render('products/edit', {
        title: '상품 수정',
        error: `사진은 상품당 최대 ${MAX_IMAGES}장까지 등록할 수 있습니다.`,
        product: { ...product, name, price, description },
        images,
        maxImages: MAX_IMAGES
      });
    }

    const parcelDeliveryValue = parcelDelivery === '1' ? 1 : 0;
    const shippingFeeIncludedValue = parcelDeliveryValue === 1 ? Number(shippingFeeIncluded) : null;
    updateProductStmt.run(name.trim(), Number(price), description || '', parcelDeliveryValue, shippingFeeIncludedValue, id);

    let position = 0;
    let fileIdx = 0;
    const keptIds = new Set();
    for (const token of tokens) {
      if (token === 'n') {
        if (fileIdx >= files.length) continue;
        insertProductImageAt(id, `/uploads/${files[fileIdx].filename}`, position);
        fileIdx += 1;
        position += 1;
      } else if (token.startsWith('e')) {
        const imageId = parseInt(token.slice(1), 10);
        const row = existingById.get(imageId);
        if (!row) continue; // doesn't belong to this product (or already gone) — ignore
        setProductImagePosition(imageId, id, position);
        keptIds.add(imageId);
        position += 1;
      }
    }
    // Any files the token list didn't account for (shouldn't normally happen) still
    // get attached rather than silently discarded.
    for (; fileIdx < files.length; fileIdx += 1) {
      insertProductImageAt(id, `/uploads/${files[fileIdx].filename}`, position);
      position += 1;
    }
    images.forEach((img) => {
      if (!keptIds.has(img.id)) {
        removeProductImage(img.id, id);
        removeUploadedFile(img.image_path);
      }
    });

    const finalImages = getProductImages(id);
    updateProductImage.run(finalImages.length ? finalImages[0].image_path : null, id);

    res.redirect(`/products/${id}`);
  });
});

router.post('/products/:id/delete', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductById.get(id);
  if (!product) return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });
  if (product.seller_id !== req.user.id) {
    return res.status(403).render('error', { title: '권한 없음', message: '본인이 등록한 상품만 삭제할 수 있습니다.' });
  }
  softDeleteProduct.run(id);
  res.redirect('/products/mine');
});

router.get('/products/:id', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductWithSeller.get(id);
  if (!product) return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });

  const isOwner = product.seller_id === req.user.id;
  const isAdmin = req.user.role === 'admin';
  if (product.status === 'blocked' && !isOwner && !isAdmin) {
    return res.status(404).render('error', { title: '상품 없음', message: '신고 누적으로 차단된 상품입니다.' });
  }
  // Full payment details (amount) are only handed to the owner, for the
  // actionable confirm-sale banner — everyone else just gets a boolean, to
  // render a "거래중" badge without leaking who paid how much.
  const pendingPayment = !product.sold_at ? getPendingPaidPayment.get(id) : null;
  res.render('products/detail', {
    title: product.name,
    product,
    images: getProductImages(id),
    isOwner,
    isAdmin,
    favorited: isOwner ? false : isFavorited(req.user.id, id),
    favoriteCount: countFavorites(id),
    sellerRating: getSellerRatingStats(product.seller_id),
    pendingPayment: isOwner ? pendingPayment : null,
    isPendingConfirmation: !!pendingPayment
  });
});

// Seller confirms a completed payment: marks the listing sold and removes it
// (soft delete) in one step. Payment/balance already happened automatically
// when Toss confirmed the charge (routes/payments.js) — this is deliberately
// a separate, seller-driven step rather than automatic, so a listing doesn't
// vanish out from under the seller the instant money moves.
router.post('/products/:id/confirm-sale', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductById.get(id);
  if (!product) return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });
  if (product.seller_id !== req.user.id) {
    return res.status(403).render('error', { title: '권한 없음', message: '본인이 등록한 상품만 처리할 수 있습니다.' });
  }
  if (!getPendingPaidPayment.get(id)) {
    req.session.flash = '결제 완료된 주문이 없어 판매완료 처리할 수 없습니다.';
    return res.redirect(`/products/${id}`);
  }

  confirmProductSold.run(id);
  req.session.flash = '판매완료 처리하고 게시글을 삭제했습니다.';
  res.redirect('/products/mine');
});

// Seller declines a paid-but-unconfirmed order instead of confirming it —
// "이 물건은 아직 재고가 있다"는 뜻이므로 결제로 적립됐던 금액을 되돌리고
// (declineSale), 그 결과로 "거래중" 표시(is_pending_confirmation, 3.9 참고)와
// 이중 구매 방지도 함께 풀려서 누구나 다시 구매를 시도할 수 있게 됩니다.
router.post('/products/:id/decline-sale', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getProductById.get(id);
  if (!product) return res.status(404).render('error', { title: '상품 없음', message: '존재하지 않는 상품입니다.' });
  if (product.seller_id !== req.user.id) {
    return res.status(403).render('error', { title: '권한 없음', message: '본인이 등록한 상품만 처리할 수 있습니다.' });
  }
  const payment = getPendingPaidPayment.get(id);
  if (!payment) {
    req.session.flash = '결제 완료된 주문이 없어 취소할 수 없습니다.';
    return res.redirect(`/products/${id}`);
  }

  declineSale(payment);

  const notification = createNotification(
    payment.buyer_id,
    'sale_declined',
    `"${payment.product_name}" 상품 주문이 판매자에 의해 취소되었습니다. 적립되었던 금액은 판매자 잔액에서 회수되었습니다.`,
    `/payments/history`
  );
  req.app.get('io').to(notificationRoom(payment.buyer_id)).emit('notification', notification);

  req.session.flash = '결제를 취소하고 다시 판매중 상태로 되돌렸습니다.';
  res.redirect(`/products/${id}`);
});

router.post('/products/:id/report', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const reason = (req.body.reason || '').trim();

  if (!isValidReason(reason)) {
    req.session.flash = '신고 사유를 1자 이상 500자 이하로 입력해 주세요.';
    return res.redirect(`/products/${id}`);
  }

  const result = fileReport(req.user.id, 'product', id, reason);
  req.session.flash = result.ok ? '신고가 접수되었습니다.' : result.error;
  res.redirect(`/products/${id}`);
});

module.exports = router;
