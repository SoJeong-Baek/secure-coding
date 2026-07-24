const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Separate test file (separate process) from integration.test.js specifically
// so Toss Payments can be "configured" here without affecting the tests that
// deliberately check the unconfigured (503) path.
const tmpDb = path.join(os.tmpdir(), `tiny-shop-payments-test-${Date.now()}.db`);
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
process.env.AUTH_RATE_LIMIT_MAX = '1000';
process.env.TOSS_CLIENT_KEY = 'test_ck_dummy';
process.env.TOSS_SECRET_KEY = 'test_sk_dummy';

const { server } = require('../app');
const Client = require('./helpers/client');
const db = require('../db/database');
const toss = require('../utils/toss');
const ioClient = require('socket.io-client');

let baseUrl;

test.before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    fs.rm(tmpDb + suffix, { force: true }, () => {});
  }
});

const promoteToAdmin = db.prepare("UPDATE users SET role = 'admin' WHERE username = ?");

async function registerAndLogin(username, password = 'Password123', displayName = username) {
  const client = new Client(baseUrl);
  const csrf = await client.extractCsrf('/register');
  const res = await client.postForm('/register', {
    _csrf: csrf,
    username,
    displayName,
    password,
    passwordConfirm: password,
    name: '테스트유저',
    birthYear: '1990',
    birthMonth: '1',
    birthDay: '1',
    email: `${username}@example.com`
  });
  assert.equal(res.status, 302, `register(${username}) should redirect`);
  return client;
}

function extractOrderId(checkoutHtml) {
  const match = /data-order-id="([^"]+)"/.exec(checkoutHtml);
  return match && match[1];
}

async function createProductAndCheckout(seller, buyer, name, price) {
  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name, price: String(price) });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const buyCsrf = await buyer.extractCsrf(`/products/${productId}/buy`);
  const checkoutRes = await buyer.postForm(`/products/${productId}/buy`, {
    _csrf: buyCsrf,
    recipientName: '홍길동',
    address: '서울특별시 강남구 테헤란로 123',
    addressDetail: '101동 202호',
    phone: '010-1234-5678',
    message: '문 앞에 놔주세요'
  });
  assert.equal(checkoutRes.status, 200, 'checkout page should render for a valid purchase attempt');
  const checkoutHtml = await checkoutRes.text();
  const orderId = extractOrderId(checkoutHtml);
  assert.ok(orderId, 'checkout page should embed an order id');
  return { productId, orderId, checkoutHtml };
}

test('a successful payment credits the seller once, does not auto-mark the product sold, and is idempotent on replay', async (t) => {
  const seller = await registerAndLogin('paysellerok01');
  const buyer = await registerAndLogin('paybuyerok001');

  const { productId, orderId, checkoutHtml } = await createProductAndCheckout(seller, buyer, 'Payable Item', 12345);
  assert.match(checkoutHtml, /12,345원/);

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'mock-payment-key' }));

  const successRes = await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=12345`);
  assert.equal(successRes.status, 200);
  assert.match(await successRes.text(), /결제가 완료되었습니다/);

  const sellerRow = db.prepare('SELECT balance FROM users WHERE username = ?').get('paysellerok01');
  assert.equal(sellerRow.balance, 12345);

  // The product is deliberately NOT auto-marked sold — the seller confirms
  // that themselves via POST /products/:id/confirm-sale (see the dedicated
  // "seller can confirm a paid order" test below).
  const productRow = db.prepare('SELECT sold_at, status FROM products WHERE id = ?').get(productId);
  assert.equal(productRow.sold_at, null, 'payment alone must not mark the product sold');

  const paymentRow = db.prepare('SELECT status FROM payments WHERE order_id = ?').get(orderId);
  assert.equal(paymentRow.status, 'paid');

  // Replay (e.g. the buyer hits back/refresh on the success page).
  const replayRes = await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=12345`);
  assert.equal(replayRes.status, 200);
  const sellerRowAfterReplay = db.prepare('SELECT balance FROM users WHERE username = ?').get('paysellerok01');
  assert.equal(sellerRowAfterReplay.balance, 12345, 'a replayed success callback must not double-credit the seller');
});

test('seller can confirm a paid order to mark the product sold and remove the listing; nobody else can, and not before payment', async (t) => {
  const seller = await registerAndLogin('confirmsellone1');
  const buyer = await registerAndLogin('confirmbuyone1');
  const stranger = await registerAndLogin('confirmstrange1');

  const { productId, orderId } = await createProductAndCheckout(seller, buyer, 'Confirm Sale Item', 9000);

  // Can't confirm before the payment actually succeeds.
  const csrfEarly = await seller.extractCsrf(`/products/${productId}`);
  const earlyAttempt = await seller.postForm(`/products/${productId}/confirm-sale`, { _csrf: csrfEarly });
  assert.equal(earlyAttempt.status, 302);
  const stillActive = db.prepare('SELECT sold_at, deleted_at FROM products WHERE id = ?').get(productId);
  assert.equal(stillActive.sold_at, null);
  assert.equal(stillActive.deleted_at, null);

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'mock-confirm-key' }));
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=9000`);

  // Neither the buyer nor an unrelated user can confirm the sale — only the seller.
  const csrfStranger = await stranger.extractCsrf(`/products/${productId}`);
  const strangerAttempt = await stranger.postForm(`/products/${productId}/confirm-sale`, { _csrf: csrfStranger });
  assert.equal(strangerAttempt.status, 403);

  // A second buyer can't purchase the same item while the sale is pending confirmation.
  const csrfBuy2 = await stranger.extractCsrf(`/products/${productId}`);
  const secondBuyAttempt = await stranger.postForm(`/products/${productId}/buy`, { _csrf: csrfBuy2 });
  assert.equal(secondBuyAttempt.status, 400, 'a second purchase must be blocked while awaiting seller confirmation');

  // The seller sees the confirmation prompt on the product page.
  const detailHtml = await (await seller.get(`/products/${productId}`)).text();
  assert.match(detailHtml, /판매완료 처리하고 게시글을 삭제하시겠습니까/);

  // Seller confirms: product becomes sold AND is removed from the public listing.
  const csrfConfirm = await seller.extractCsrf(`/products/${productId}`);
  const confirmRes = await seller.postForm(`/products/${productId}/confirm-sale`, { _csrf: csrfConfirm });
  assert.equal(confirmRes.status, 302, `confirm-sale should redirect, got ${confirmRes.status}`);

  const finalRow = db.prepare('SELECT sold_at, deleted_at FROM products WHERE id = ?').get(productId);
  assert.ok(finalRow.sold_at, 'product should be marked sold after seller confirmation');
  assert.ok(finalRow.deleted_at, 'product should be soft-deleted (removed from listing) after confirmation');
});

test('seller can decline a paid-but-unconfirmed order instead of confirming it: balance is reversed, the listing re-opens, and the buyer is notified', async (t) => {
  const seller = await registerAndLogin('declinesell01');
  const buyer = await registerAndLogin('declinebuy001');
  const stranger = await registerAndLogin('declinestrng1');

  const { productId, orderId } = await createProductAndCheckout(seller, buyer, 'Decline Sale Item', 6000);

  // Can't decline before the payment actually succeeds.
  const csrfEarly = await seller.extractCsrf(`/products/${productId}`);
  const earlyAttempt = await seller.postForm(`/products/${productId}/decline-sale`, { _csrf: csrfEarly });
  assert.equal(earlyAttempt.status, 302);

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'mock-decline-key' }));
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=6000`);

  const sellerAfterPay = db.prepare('SELECT balance FROM users WHERE username = ?').get('declinesell01');
  assert.equal(sellerAfterPay.balance, 6000);

  // Neither the buyer nor an unrelated user can decline the sale — only the seller.
  const csrfStranger = await stranger.extractCsrf(`/products/${productId}`);
  const strangerAttempt = await stranger.postForm(`/products/${productId}/decline-sale`, { _csrf: csrfStranger });
  assert.equal(strangerAttempt.status, 403);

  const csrfDecline = await seller.extractCsrf(`/products/${productId}`);
  const declineRes = await seller.postForm(`/products/${productId}/decline-sale`, { _csrf: csrfDecline });
  assert.equal(declineRes.status, 302, `decline-sale should redirect, got ${declineRes.status}`);

  const sellerAfterDecline = db.prepare('SELECT balance FROM users WHERE username = ?').get('declinesell01');
  assert.equal(sellerAfterDecline.balance, 0, 'declining the sale must reverse the earlier balance credit');

  const paymentRow = db.prepare('SELECT status FROM payments WHERE order_id = ?').get(orderId);
  assert.equal(paymentRow.status, 'cancelled');

  const productRow = db.prepare('SELECT sold_at, deleted_at FROM products WHERE id = ?').get(productId);
  assert.equal(productRow.sold_at, null, 'a declined sale must not mark the product sold');
  assert.equal(productRow.deleted_at, null, 'a declined sale must not remove the listing');

  // The listing is fully back to normal: no more 거래중 badge, buyable again by anyone.
  const detailHtml = await (await stranger.get(`/products/${productId}`)).text();
  assert.doesNotMatch(detailHtml, /거래중/, '거래중 badge should be gone once the sale is declined');
  assert.match(detailHtml, /구매하기/, 'the item should be purchasable again after the sale is declined');

  const csrfRebuy = await stranger.extractCsrf(`/products/${productId}/buy`);
  const rebuyRes = await stranger.postForm(`/products/${productId}/buy`, {
    _csrf: csrfRebuy,
    recipientName: '홍길동',
    address: '서울특별시 강남구 테헤란로 123',
    phone: '010-1234-5678',
    message: ''
  });
  assert.equal(rebuyRes.status, 200, 'a different buyer must be able to purchase the item after the original sale was declined');

  // Replaying the old (declined) success URL must not re-confirm or re-credit.
  const replayRes = await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=6000`);
  assert.equal(replayRes.status, 400, 'a declined order must not be replayable through the success callback');
  const sellerAfterReplay = db.prepare('SELECT balance FROM users WHERE username = ?').get('declinesell01');
  assert.equal(sellerAfterReplay.balance, 0, 'a replay of a declined order must not re-credit the seller');

  // The buyer got notified their order was cancelled.
  const buyerNotifPage = await (await buyer.get('/notifications')).text();
  assert.match(buyerNotifPage, /Decline Sale Item/);
  assert.match(buyerNotifPage, /취소/);
});

// payments.test.js runs every test against one shared server/DB (see
// test.before), and an earlier test deliberately leaves a paid-but-never-
// confirmed product sitting on the home feed on purpose (idempotency test
// above) — so badge assertions here are scoped to *this* test's own product
// card, not "거래중 appears anywhere on the page".
function nameSpanFor(html, productName) {
  const re = new RegExp(`<span class="product-card__name">[\\s\\S]*?${productName}[\\s\\S]*?</span>`, 'm');
  const match = re.exec(html);
  return match ? match[0] : '';
}

test('a paid-but-unconfirmed product shows a "거래중" badge on the home feed and its own page, until the seller confirms', async (t) => {
  const seller = await registerAndLogin('pendingbadge01');
  const buyer = await registerAndLogin('pendingbadge02');

  const { productId, orderId } = await createProductAndCheckout(seller, buyer, 'Pending Badge Item', 4000);

  const beforePayHome = await (await buyer.get('/')).text();
  assert.doesNotMatch(nameSpanFor(beforePayHome, 'Pending Badge Item'), /거래중/, 'no badge should show before any payment succeeds');

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'mock-badge-key' }));
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=4000`);

  const afterPayHome = await (await buyer.get('/')).text();
  assert.match(nameSpanFor(afterPayHome, 'Pending Badge Item'), /거래중/, 'home feed should show 거래중 once payment clears but the seller has not confirmed');

  const detailHtml = await (await buyer.get(`/products/${productId}`)).text();
  assert.match(detailHtml, /sold-badge--pending">거래중/, 'the product page itself should show the 거래중 badge too');
  assert.doesNotMatch(detailHtml, /구매하기/, 'a pending-confirmation product should not offer a 구매하기 button to other buyers');

  // Seller confirms — the badge (and the listing itself) should be gone.
  const csrfConfirm = await seller.extractCsrf(`/products/${productId}`);
  await seller.postForm(`/products/${productId}/confirm-sale`, { _csrf: csrfConfirm });

  const afterConfirmHome = await (await buyer.get('/')).text();
  assert.doesNotMatch(afterConfirmHome, /Pending Badge Item/, 'the listing itself should be gone from the home feed after confirmation');
});

test('a tampered amount in the success callback is rejected before ever calling Toss', async (t) => {
  const seller = await registerAndLogin('paysellertmp1');
  const buyer = await registerAndLogin('paybuyertmp01');

  const confirmMock = t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'should-not-be-called' }));

  const { orderId } = await createProductAndCheckout(seller, buyer, 'Tamper Target', 9999);

  const res = await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=1`);
  assert.equal(res.status, 400);
  assert.equal(confirmMock.mock.callCount(), 0, 'Toss confirm must never be called when the amount does not match the order');

  const paymentRow = db.prepare('SELECT status FROM payments WHERE order_id = ?').get(orderId);
  assert.equal(paymentRow.status, 'failed');

  const sellerRow = db.prepare('SELECT balance FROM users WHERE username = ?').get('paysellertmp1');
  assert.equal(sellerRow.balance, 0);
});

test('a different logged-in user cannot complete someone else\'s order', async () => {
  const seller = await registerAndLogin('paysellerwo01');
  const buyer = await registerAndLogin('paybuyerwo001');
  const stranger = await registerAndLogin('paystrangerw1');

  const { orderId } = await createProductAndCheckout(seller, buyer, 'Not Yours', 5000);

  const res = await stranger.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=5000`);
  assert.equal(res.status, 404);

  const paymentRow = db.prepare('SELECT status FROM payments WHERE order_id = ?').get(orderId);
  assert.equal(paymentRow.status, 'pending', "another user's failed attempt must not affect the real order");
});

test('when Toss confirmation itself fails, the payment is marked failed and nothing is credited', async (t) => {
  const seller = await registerAndLogin('paysellerfl01');
  const buyer = await registerAndLogin('paybuyerfl001');

  t.mock.method(toss, 'confirmPayment', async () => {
    throw new toss.TossConfirmError('카드 한도를 초과했습니다.', 'EXCEED_MAX_CARD_INSTALLMENT_PLAN', 400);
  });

  const { productId, orderId } = await createProductAndCheckout(seller, buyer, 'Declined Card Item', 7000);

  const res = await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=7000`);
  assert.equal(res.status, 502);

  const paymentRow = db.prepare('SELECT status FROM payments WHERE order_id = ?').get(orderId);
  assert.equal(paymentRow.status, 'failed');

  const sellerRow = db.prepare('SELECT balance FROM users WHERE username = ?').get('paysellerfl01');
  assert.equal(sellerRow.balance, 0);

  const productRow = db.prepare('SELECT sold_at FROM products WHERE id = ?').get(productId);
  assert.equal(productRow.sold_at, null, 'a failed confirmation must not mark the product sold');
});

test('the /payments/fail redirect marks a pending order as failed', async () => {
  const seller = await registerAndLogin('paysellerfx01');
  const buyer = await registerAndLogin('paybuyerfx001');

  const { orderId } = await createProductAndCheckout(seller, buyer, 'Cancelled Checkout', 4000);

  const res = await buyer.get(`/payments/fail?orderId=${orderId}&message=사용자가+결제를+취소했습니다`);
  assert.equal(res.status, 200);

  const paymentRow = db.prepare('SELECT status FROM payments WHERE order_id = ?').get(orderId);
  assert.equal(paymentRow.status, 'failed');
});

test('transaction history shows both sides of a completed purchase', async (t) => {
  const seller = await registerAndLogin('paysellerhi01');
  const buyer = await registerAndLogin('paybuyerhi001');

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'history-key' }));

  const { orderId } = await createProductAndCheckout(seller, buyer, 'History Item', 3300);
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=3300`);

  const buyerHistory = await (await buyer.get('/payments/history')).text();
  assert.match(buyerHistory, /History Item/);
  assert.match(buyerHistory, /구매/);
  assert.match(buyerHistory, /배송 정보 보기/, 'buyer should be able to see their own shipping info');
  assert.match(buyerHistory, /서울특별시 강남구 테헤란로 123 101동 202호/, 'base address and detail should both show, combined for display');

  const sellerHistory = await (await seller.get('/payments/history')).text();
  assert.match(sellerHistory, /History Item/);
  assert.match(sellerHistory, /판매/);
  assert.match(sellerHistory, /배송 정보 보기/, 'seller must be able to see where to ship the item');
});

test('a chosen display name (not the login username) is what shows up everywhere — product page, chat, transaction history, and reviews', async (t) => {
  const seller = await registerAndLogin('dispnameseller1', 'Password123', '또바기상점');
  const buyer = await registerAndLogin('dispnamebuyer01', 'Password123', '구매왕');

  const { productId, orderId } = await createProductAndCheckout(seller, buyer, 'Display Name Item', 4400);

  // Product detail page shows the seller's chosen name, never the login username.
  const detailHtml = await (await buyer.get(`/products/${productId}`)).text();
  assert.match(detailHtml, /또바기상점/);
  assert.doesNotMatch(detailHtml, /dispnameseller1/);

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'dispname-key' }));
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=4400`);

  // Transaction history shows the other party's display name to both sides.
  const buyerHistory = await (await buyer.get('/payments/history')).text();
  assert.match(buyerHistory, /또바기상점/);
  assert.doesNotMatch(buyerHistory, /dispnameseller1/);
  const sellerHistory = await (await seller.get('/payments/history')).text();
  assert.match(sellerHistory, /구매왕/);
  assert.doesNotMatch(sellerHistory, /dispnamebuyer01/);

  // Buyer leaves a review for the seller — this is the "상대방한테 후기 쓰는 기능":
  // it lives in /payments/history, only for the buyer of an already-paid order.
  const paymentId = db.prepare('SELECT id FROM payments WHERE order_id = ?').get(orderId).id;
  const csrfReview = await buyer.extractCsrf('/payments/history');
  const reviewRes = await buyer.postForm(`/payments/${paymentId}/review`, {
    _csrf: csrfReview,
    rating: '5',
    comment: '친절하고 빨라요'
  });
  assert.equal(reviewRes.status, 302);

  // The review shows up on the seller's public profile under the buyer's
  // display name, never their username.
  const sellerRow = db.prepare('SELECT public_id FROM users WHERE username = ?').get('dispnameseller1');
  const profileHtml = await (await buyer.get(`/users/${sellerRow.public_id}`)).text();
  assert.match(profileHtml, /친절하고 빨라요/);
  assert.match(profileHtml, /구매왕/, 'the review should be attributed to the reviewer\'s display name');
  assert.doesNotMatch(profileHtml, /dispnamebuyer01/, "the reviewer's login username must not leak onto the seller's public profile");
  assert.match(profileHtml, /또바기상점님의 프로필/, "the profile page's own heading uses the profile owner's display name too");

  // Chat: DM partner list and message bubbles use display names too.
  const buyerSocket = ioClient(baseUrl, { extraHeaders: { Cookie: buyer.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    buyerSocket.on('connect', resolve);
    buyerSocket.on('connect_error', reject);
  });
  const sellerId = db.prepare('SELECT id FROM users WHERE username = ?').get('dispnameseller1').id;
  const buyerId = db.prepare('SELECT id FROM users WHERE username = ?').get('dispnamebuyer01').id;
  const room = `dm:${Math.min(sellerId, buyerId)}-${Math.max(sellerId, buyerId)}`;
  buyerSocket.emit('chat:join', { room });
  buyerSocket.emit('chat:message', { room, content: '안녕하세요 판매자님' });
  await new Promise((r) => setTimeout(r, 150));
  buyerSocket.close();

  const sellerChatHtml = await (await seller.get('/chat')).text();
  assert.match(sellerChatHtml, /구매왕/, 'chat partner sidebar should show the display name');
  assert.doesNotMatch(sellerChatHtml, /dispnamebuyer01/);
});

test('checkout requires valid shipping info, and saving it as default pre-fills the next purchase attempt', async () => {
  const seller = await registerAndLogin('shipsellerok1');
  const buyer = await registerAndLogin('shipbuyerok01');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Shippable Item', price: '1000' });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const formCsrf = await buyer.extractCsrf(`/products/${productId}/buy`);
  const badRes = await buyer.postForm(`/products/${productId}/buy`, {
    _csrf: formCsrf,
    recipientName: '홍길동',
    address: '짧음',
    phone: '010-1234-5678',
    message: ''
  });
  assert.equal(badRes.status, 400, 'a too-short address must be rejected');
  assert.match(await badRes.text(), /주소/);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM payments WHERE product_id = ?').get(productId).c, 0,
    'no payment row should be created for a rejected shipping form');

  const goodCsrf = await buyer.extractCsrf(`/products/${productId}/buy`);
  const goodRes = await buyer.postForm(`/products/${productId}/buy`, {
    _csrf: goodCsrf,
    recipientName: '홍길동',
    address: '서울특별시 강남구 테헤란로 123',
    addressDetail: '101동 202호',
    phone: '010-1234-5678',
    message: '문 앞에 놔주세요',
    saveAsDefault: 'on'
  });
  assert.equal(goodRes.status, 200, 'valid shipping info should proceed to checkout');

  // Base address and detail are stored in separate columns, not concatenated.
  const paymentRow = db.prepare('SELECT shipping_address, shipping_address_detail FROM payments WHERE product_id = ?').get(productId);
  assert.equal(paymentRow.shipping_address, '서울특별시 강남구 테헤란로 123');
  assert.equal(paymentRow.shipping_address_detail, '101동 202호');

  const nextFormHtml = await (await buyer.get(`/products/${productId}/buy`)).text();
  assert.match(nextFormHtml, /value="홍길동"/, 'recipient name should be pre-filled from the saved default');
  assert.match(nextFormHtml, /서울특별시 강남구 테헤란로 123/, 'base address should be pre-filled from the saved default');
  assert.match(nextFormHtml, /value="101동 202호"/, 'address detail should be pre-filled from the saved default, in its own field');
  assert.match(nextFormHtml, /value="010-1234-5678"/, 'phone should be pre-filled from the saved default');
});

test('the admin payments overview shows transactions between other users', async (t) => {
  const admin = await registerAndLogin('payadminview1');
  promoteToAdmin.run('payadminview1');

  const seller = await registerAndLogin('paysellerad01');
  const buyer = await registerAndLogin('paybuyerad001');

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'admin-view-key' }));

  const { orderId } = await createProductAndCheckout(seller, buyer, 'Admin Visible Item', 6100);
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=6100`);

  const overview = await (await admin.get('/admin/payments')).text();
  assert.match(overview, /Admin Visible Item/);
  assert.match(overview, /paysellerad01/);
  assert.match(overview, /paybuyerad001/);

  const nonAdmin = await registerAndLogin('paynonadmin01');
  const blocked = await nonAdmin.get('/admin/payments');
  assert.equal(blocked.status, 403);
});

test('a completed sale creates a persisted notification for the seller and marks it read on view', async (t) => {
  const seller = await registerAndLogin('paysellernotif1');
  const buyer = await registerAndLogin('paybuyernotif1');

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'notif-key' }));

  const homeBefore = await (await seller.get('/')).text();
  assert.match(homeBefore, /icons\/bell\.png/, 'plain bell icon before any sale');
  assert.doesNotMatch(homeBefore, /icons\/bell-alert\.png/, 'no alert bell before any sale');

  const { orderId } = await createProductAndCheckout(seller, buyer, 'Notify Me Item', 4200);
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=4200`);

  const homeAfter = await (await seller.get('/')).text();
  assert.match(homeAfter, /icons\/bell-alert\.png/, 'alert bell icon after the sale');

  const notifPage = await (await seller.get('/notifications')).text();
  assert.match(notifPage, /Notify Me Item/);
  assert.match(notifPage, /4,200원/);

  const homeAfterRead = await (await seller.get('/')).text();
  assert.match(homeAfterRead, /icons\/bell\.png/, 'plain bell icon again');
  assert.doesNotMatch(homeAfterRead, /icons\/bell-alert\.png/, 'visiting /notifications should mark it read and clear the alert icon');
});

test('a completed sale pushes a real-time notification to the seller if they are connected', async (t) => {
  const seller = await registerAndLogin('paysellerlive1');
  const buyer = await registerAndLogin('paybuyerlive01');

  t.mock.method(toss, 'confirmPayment', async () => ({ paymentKey: 'live-key' }));

  const sellerSocket = ioClient(baseUrl, { extraHeaders: { Cookie: seller.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    sellerSocket.on('connect', resolve);
    sellerSocket.on('connect_error', reject);
  });

  const notificationReceived = new Promise((resolve) => sellerSocket.once('notification', resolve));

  const { orderId } = await createProductAndCheckout(seller, buyer, 'Live Push Item', 8800);
  await buyer.get(`/payments/success?paymentKey=mock-key&orderId=${orderId}&amount=8800`);

  const notification = await notificationReceived;
  assert.match(notification.message, /Live Push Item/);
  assert.match(notification.message, /8,800원/);

  sellerSocket.close();
});
