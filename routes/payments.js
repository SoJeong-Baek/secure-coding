const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const config = require('../config');
const { requireLogin } = require('../middleware/auth');
const toss = require('../utils/toss');
const { createNotification } = require('../utils/notifications');
const { notificationRoom } = require('../utils/chatRoom');
const {
  isValidRating,
  isValidReviewComment,
  isValidRecipientName,
  isValidAddress,
  isValidAddressDetail,
  isValidPhone,
  isValidBuyerMessage
} = require('../utils/validators');
const { createReview, getReviewForPayment } = require('../utils/reviews');

const router = express.Router();

const getBuyableProduct = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL');
const getPaymentById = db.prepare('SELECT * FROM payments WHERE id = ?');
const insertPayment = db.prepare(`
  INSERT INTO payments (
    order_id, buyer_id, seller_id, product_id, product_name, amount, status,
    recipient_name, shipping_address, shipping_address_detail, phone, buyer_message
  )
  VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
`);
const updateDefaultShipping = db.prepare(
  `UPDATE users
   SET default_recipient_name = ?, default_address = ?, default_address_detail = ?, default_phone = ?
   WHERE id = ?`
);
const getPaymentByOrderId = db.prepare('SELECT * FROM payments WHERE order_id = ?');
const markPaymentPaid = db.prepare(
  "UPDATE payments SET status = 'paid', toss_payment_key = ?, updated_at = datetime('now') WHERE id = ?"
);
const markPaymentFailed = db.prepare("UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?");
const creditBalance = db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?');
// A payment already marked 'paid' for this product means it's sold in
// practice, even before the seller confirms — this blocks a second buyer
// from paying for the same physical item during that confirmation window.
const getPendingPaidPayment = db.prepare("SELECT * FROM payments WHERE product_id = ? AND status = 'paid'");
const listMyPayments = db.prepare(`
  SELECT payments.*,
         buyer.display_name AS buyer_name,
         seller.display_name AS seller_name
  FROM payments
  JOIN users AS buyer ON buyer.id = payments.buyer_id
  JOIN users AS seller ON seller.id = payments.seller_id
  WHERE payments.buyer_id = ? OR payments.seller_id = ?
  ORDER BY payments.id DESC
  LIMIT 100
`);

// Toss orderId must be 6-64 chars of [A-Za-z0-9-_].
function generateOrderId() {
  return `order-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
}

// Applying the paid outcome (mark paid + credit seller) is one atomic unit so
// a crash mid-way can't credit the seller without recording the payment as
// paid, or vice versa. This deliberately does NOT touch products.sold_at —
// the seller confirms that (and whether to delete the listing) themselves
// after getting notified, via POST /products/:id/confirm-sale below.
const applyPaidOutcome = db.transaction((payment, tossPaymentKey) => {
  markPaymentPaid.run(tossPaymentKey, payment.id);
  creditBalance.run(payment.amount, payment.seller_id);
});

// Shared by both the shipping-info form (GET) and its submission (POST) —
// every reason a product can't be bought right now, checked identically in
// both places so a buyer can't bypass a block by skipping straight to POST.
function getBuyBlockReason(product, req) {
  if (!product) {
    return { status: 404, title: '상품 없음', message: '존재하지 않는 상품입니다.' };
  }
  if (product.status === 'blocked') {
    return { status: 400, title: '구매 불가', message: '신고 누적으로 차단된 상품은 구매할 수 없습니다.' };
  }
  if (product.sold_at) {
    return { status: 400, title: '구매 불가', message: '이미 판매완료된 상품입니다.' };
  }
  if (getPendingPaidPayment.get(product.id)) {
    return {
      status: 400,
      title: '구매 불가',
      message: '이미 결제가 완료되어 판매자의 확인을 기다리는 상품입니다.'
    };
  }
  if (product.seller_id === req.user.id) {
    return { status: 400, title: '구매 불가', message: '본인이 등록한 상품은 구매할 수 없습니다.' };
  }
  if (!config.tossClientKey) {
    return {
      status: 503,
      title: '결제 기능 준비 중',
      message: '결제 연동이 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.'
    };
  }
  return null;
}

// Step 1: buyer clicks "구매하기" — show a shipping-info form before handing
// off to Toss checkout, pre-filled from the buyer's saved default address (if any).
router.get('/products/:id/buy', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getBuyableProduct.get(id);
  const blockReason = getBuyBlockReason(product, req);
  if (blockReason) {
    return res.status(blockReason.status).render('error', { title: blockReason.title, message: blockReason.message });
  }

  res.render('payments/shippingInfo', {
    title: '배송 정보 입력',
    product,
    error: null,
    form: {
      recipientName: req.user.default_recipient_name,
      address: req.user.default_address,
      addressDetail: req.user.default_address_detail,
      phone: req.user.default_phone,
      message: ''
    }
  });
});

// Step 2: submit shipping info — validate, snapshot it onto the new payment
// row (see schema.sql for why it's a snapshot, not a live reference to the
// user's default), optionally save it as the new default, then create the
// pending order and hand off to the Toss checkout page. The charge amount is
// always product.price read fresh from the DB right now, never anything the
// client could have sent.
router.post('/products/:id/buy', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = getBuyableProduct.get(id);
  const blockReason = getBuyBlockReason(product, req);
  if (blockReason) {
    return res.status(blockReason.status).render('error', { title: blockReason.title, message: blockReason.message });
  }

  const recipientName = (req.body.recipientName || '').trim();
  const address = (req.body.address || '').trim();
  const addressDetail = (req.body.addressDetail || '').trim();
  const phone = (req.body.phone || '').trim();
  const message = (req.body.message || '').trim();
  const form = { recipientName, address, addressDetail, phone, message };

  if (
    !isValidRecipientName(recipientName) ||
    !isValidAddress(address) ||
    !isValidAddressDetail(addressDetail) ||
    !isValidPhone(phone) ||
    !isValidBuyerMessage(message)
  ) {
    return res.status(400).render('payments/shippingInfo', {
      title: '배송 정보 입력',
      product,
      error: '받는 분 성함, 주소(5자 이상), 전화번호(숫자와 -, 9~15자)를 확인해 주세요. 요청사항은 500자 이하로 입력해 주세요.',
      form
    });
  }

  if (req.body.saveAsDefault === 'on') {
    updateDefaultShipping.run(recipientName, address, addressDetail, phone, req.user.id);
  }

  const orderId = generateOrderId();
  insertPayment.run(
    orderId,
    req.user.id,
    product.seller_id,
    product.id,
    product.name,
    product.price,
    recipientName,
    address,
    addressDetail,
    phone,
    message
  );

  res.render('payments/checkout', {
    title: '결제하기',
    product,
    orderId,
    amount: product.price,
    clientKey: config.tossClientKey,
    customerKey: `user-${req.user.id}`
  });
});

// Step 2a: Toss redirects the buyer's browser here after a successful charge.
// This is a hint to check, not proof of payment — proof only comes from the
// server-to-server confirm call below.
router.get('/payments/success', requireLogin, async (req, res) => {
  const { paymentKey, orderId, amount } = req.query;
  const payment = getPaymentByOrderId.get(orderId);

  if (!payment || payment.buyer_id !== req.user.id) {
    return res.status(404).render('error', { title: '주문 없음', message: '존재하지 않는 주문이거나 접근 권한이 없습니다.' });
  }

  // Refresh (e.g. back button) landing here again after it already succeeded
  // — show success without re-confirming or double-crediting.
  if (payment.status === 'paid') {
    return res.render('payments/success', { title: '결제 완료', payment });
  }
  // Anything other than 'pending' (failed, or cancelled by the seller via
  // POST /products/:id/decline-sale) must not be replayed through here —
  // otherwise a stale success-redirect URL could re-confirm with Toss and
  // re-credit a seller whose balance was already reversed on cancellation.
  if (payment.status !== 'pending') {
    return res.status(400).render('error', {
      title: '결제 오류',
      message: '이미 처리되었거나 취소된 주문입니다.'
    });
  }

  if (!paymentKey || Number(amount) !== payment.amount) {
    markPaymentFailed.run(payment.id);
    return res.status(400).render('error', { title: '결제 오류', message: '결제 금액이 주문 정보와 일치하지 않습니다.' });
  }

  try {
    const confirmed = await toss.confirmPayment(paymentKey, orderId, payment.amount);
    applyPaidOutcome(payment, confirmed.paymentKey);

    const notificationLink = payment.product_id ? `/products/${payment.product_id}` : '/payments/history';
    const notification = createNotification(
      payment.seller_id,
      'payment_received',
      `"${payment.product_name}" 상품이 결제되어 ${payment.amount.toLocaleString('ko-KR')}원이 적립되었습니다. 판매완료 처리하고 게시글을 삭제하시겠습니까?`,
      notificationLink
    );
    req.app.get('io').to(notificationRoom(payment.seller_id)).emit('notification', notification);

    res.render('payments/success', { title: '결제 완료', payment: getPaymentByOrderId.get(orderId) });
  } catch (err) {
    markPaymentFailed.run(payment.id);
    res.status(502).render('error', {
      title: '결제 승인 실패',
      message: `결제 승인 중 문제가 발생했습니다: ${err.message}`
    });
  }
});

// Step 2b: Toss redirects here if the user cancels or the charge fails.
router.get('/payments/fail', requireLogin, (req, res) => {
  const { orderId, message } = req.query;
  const payment = getPaymentByOrderId.get(orderId);
  if (payment && payment.buyer_id === req.user.id && payment.status === 'pending') {
    markPaymentFailed.run(payment.id);
  }
  res.render('payments/fail', { title: '결제 실패', message: message || '결제가 취소되었거나 실패했습니다.' });
});

router.get('/payments/history', requireLogin, (req, res) => {
  const payments = listMyPayments.all(req.user.id, req.user.id);
  const reviewsByPayment = new Map(
    payments
      .map((p) => [p.id, getReviewForPayment(p.id)])
      .filter(([, review]) => review)
  );
  res.render('payments/history', { title: '거래 내역', payments, reviewsByPayment });
});

// Buyer leaves a star rating + comment for the seller of a completed order.
// Only the actual buyer of a *paid* payment can review it, and only once —
// both enforced server-side, not just by the UI hiding the form.
router.post('/payments/:id/review', requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const payment = getPaymentById.get(id);

  if (!payment || payment.buyer_id !== req.user.id) {
    req.session.flash = '후기를 작성할 권한이 없습니다.';
    return res.redirect('/payments/history');
  }
  if (payment.status !== 'paid') {
    req.session.flash = '결제가 완료된 거래에만 후기를 작성할 수 있습니다.';
    return res.redirect('/payments/history');
  }
  if (getReviewForPayment(id)) {
    req.session.flash = '이미 이 거래에 후기를 작성했습니다.';
    return res.redirect('/payments/history');
  }

  const { rating, comment } = req.body;
  if (!isValidRating(rating) || !isValidReviewComment(comment || '')) {
    req.session.flash = '별점(1~5)과 후기 내용(500자 이하)을 확인해 주세요.';
    return res.redirect('/payments/history');
  }

  createReview(id, req.user.id, payment.seller_id, Number(rating), (comment || '').trim());
  req.session.flash = '후기가 등록되었습니다.';
  res.redirect('/payments/history');
});

module.exports = router;
