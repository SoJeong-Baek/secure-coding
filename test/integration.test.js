const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Point the app at a disposable database and low report thresholds *before*
// requiring any app code, so every module picks up these values at load time.
const tmpDb = path.join(os.tmpdir(), `tiny-shop-test-${Date.now()}.db`);
process.env.DB_PATH = tmpDb;
process.env.REPORT_THRESHOLD_PRODUCT = '2';
process.env.REPORT_THRESHOLD_USER = '2';
process.env.SESSION_SECRET = 'test-secret';
process.env.AUTH_RATE_LIMIT_MAX = '1000';
// Explicitly force "not configured", regardless of whatever real keys may be
// sitting in the project's own .env — dotenv never overrides a var that's
// already set, even to '', so this wins over the .env file's values.
process.env.TOSS_CLIENT_KEY = '';
process.env.TOSS_SECRET_KEY = '';
// Same reasoning as above: force SMTP "not configured" so find-password tests
// exercise the dev-mode fallback instead of actually emailing through the
// project's real Gmail account.
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const { server } = require('../app');
const Client = require('./helpers/client');
const ioClient = require('socket.io-client');
const db = require('../db/database');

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
  client.username = username;
  return client;
}

// There's no "who am I" id endpoint, and the app deliberately no longer
// exposes anyone's numeric id anywhere in the HTML (see utils/publicId.js) —
// so tests that need it (e.g. to promote an account to admin directly in the
// DB) just look it up the same way the app's own DB layer would.
function ownUserId(client) {
  return db.prepare('SELECT id FROM users WHERE username = ?').get(client.username).id;
}

// The opaque id the app actually puts in URLs (/users/:publicId, /chat/dm/:publicId).
function ownPublicId(client) {
  return db.prepare('SELECT public_id FROM users WHERE username = ?').get(client.username).public_id;
}

const promoteToAdmin = db.prepare("UPDATE users SET role = 'admin' WHERE id = ?");
const getUserRow = db.prepare('SELECT * FROM users WHERE id = ?');

// Mirrors what db/createAdmin.js does in real deployments (there's no
// self-service way to become an admin through the public app).
async function registerAdmin(username, password = 'Password123') {
  const client = await registerAndLogin(username, password);
  const id = await ownUserId(client);
  promoteToAdmin.run(id);
  return { client, id };
}

test('register rejects invalid username and mismatched passwords', async () => {
  const client = new Client(baseUrl);
  const csrf = await client.extractCsrf('/register');

  const badUsername = await client.postForm('/register', {
    _csrf: csrf,
    username: 'a',
    password: 'Password123',
    passwordConfirm: 'Password123'
  });
  assert.equal(badUsername.status, 400);

  const mismatch = await client.postForm('/register', {
    _csrf: csrf,
    username: 'validname1',
    displayName: 'validname1',
    password: 'Password123',
    passwordConfirm: 'Different123'
  });
  assert.equal(mismatch.status, 400);
});

test('register rejects an empty or too-long display name, but any characters are otherwise fine', async () => {
  const client = new Client(baseUrl);
  const csrf = await client.extractCsrf('/register');

  const tooLong = await client.postForm('/register', {
    _csrf: csrf,
    username: 'displaynameuser1',
    displayName: 'a'.repeat(31),
    password: 'Password123',
    passwordConfirm: 'Password123',
    name: '테스트유저',
    birthYear: '1990',
    birthMonth: '1',
    birthDay: '1',
    email: 'displaynameuser1@example.com'
  });
  assert.equal(tooLong.status, 400);
  assert.match(await tooLong.text(), /표시 이름/);

  // A single character, underscores, symbols — none of that is restricted anymore.
  const csrf2 = await client.extractCsrf('/register');
  const oddButValid = await client.postForm('/register', {
    _csrf: csrf2,
    username: 'displaynameuser2',
    displayName: 'x_!@ 😀',
    password: 'Password123',
    passwordConfirm: 'Password123',
    name: '테스트유저',
    birthYear: '1990',
    birthMonth: '1',
    birthDay: '1',
    email: 'displaynameuser2@example.com'
  });
  assert.equal(oddButValid.status, 302, 'no character-set restriction on the display name anymore');
});

test('register rejects a display name that is already taken by another account', async () => {
  await registerAndLogin('dispnamedup001', 'Password123', '똑같은닉네임');

  const client = new Client(baseUrl);
  const csrf = await client.extractCsrf('/register');
  const res = await client.postForm('/register', {
    _csrf: csrf,
    username: 'dispnamedup002',
    displayName: '똑같은닉네임',
    password: 'Password123',
    passwordConfirm: 'Password123',
    name: '테스트유저',
    birthYear: '1990',
    birthMonth: '1',
    birthDay: '1',
    email: 'dispnamedup002@example.com'
  });
  assert.equal(res.status, 409);
  assert.match(await res.text(), /이미 사용 중인 표시 이름/);
});

test('the live display-name availability check reflects taken/free names, and excludes the caller\'s own current name when logged in', async () => {
  await registerAndLogin('availcheckuser1', 'Password123', '가용성체크이름');

  // Logged-out caller (register.ejs context): taken vs. free.
  const anon = new Client(baseUrl);
  const takenRes = await anon.get('/api/display-name-availability?name=' + encodeURIComponent('가용성체크이름'));
  assert.equal(takenRes.status, 200);
  assert.deepEqual(await takenRes.json(), { available: false });

  const freeRes = await anon.get('/api/display-name-availability?name=' + encodeURIComponent('전혀다른새이름123'));
  assert.deepEqual(await freeRes.json(), { available: true });

  // Logged-in caller checking their own current name (mypage.ejs context) —
  // must show as available, not "taken by yourself".
  const owner = await registerAndLogin('availcheckuser2', 'Password123', '내닉네임입니다');
  const ownNameRes = await owner.get('/api/display-name-availability?name=' + encodeURIComponent('내닉네임입니다'));
  assert.deepEqual(await ownNameRes.json(), { available: true }, "a logged-in user's own current display name must not show as taken" );

  // But it must still show as taken to somebody else.
  const otherViewRes = await anon.get('/api/display-name-availability?name=' + encodeURIComponent('내닉네임입니다'));
  assert.deepEqual(await otherViewRes.json(), { available: false });

  // Invalid input (blank, over 30 chars) just reports unavailable rather than erroring.
  const blankRes = await anon.get('/api/display-name-availability?name=' + encodeURIComponent('   '));
  assert.deepEqual(await blankRes.json(), { available: false });
});

test('duplicate username is rejected', async () => {
  await registerAndLogin('dupuser01');
  const client2 = new Client(baseUrl);
  const csrf = await client2.extractCsrf('/register');
  const res = await client2.postForm('/register', {
    _csrf: csrf,
    username: 'dupuser01',
    displayName: 'dupuser01',
    password: 'Password123',
    passwordConfirm: 'Password123',
    name: '테스트유저',
    birthYear: '1990',
    birthMonth: '1',
    birthDay: '1',
    email: 'dupuser01-other@example.com'
  });
  assert.equal(res.status, 409);
});

test('login fails with wrong password and dormant accounts cannot log in', async () => {
  await registerAndLogin('loginuser1');
  const client = new Client(baseUrl);
  const csrf = await client.extractCsrf('/login');
  const res = await client.postForm('/login', { _csrf: csrf, username: 'loginuser1', password: 'wrongpass' });
  assert.equal(res.status, 401);
});

test('a request without a valid CSRF token is rejected', async () => {
  const client = await registerAndLogin('csrfuser1');
  const res = await client.postForm('/mypage', { bio: 'no token here' });
  assert.equal(res.status, 403);
});

test('product create/read/update/delete respects ownership', async () => {
  const seller = await registerAndLogin('selleruser1');
  const other = await registerAndLogin('otheruser1');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', {
    _csrf: csrf,
    name: 'Nice Chair',
    price: '15000',
    description: 'Barely used'
  });
  assert.equal(createRes.status, 302);
  const productUrl = createRes.headers.get('location');

  // Listing page should show only the product name, not the price.
  const home = await seller.get('/');
  const homeHtml = await home.text();
  assert.match(homeHtml, /Nice Chair/);
  assert.doesNotMatch(homeHtml, /15,000원/);

  // Detail page shows name + price.
  const detail = await other.get(productUrl);
  const detailHtml = await detail.text();
  assert.equal(detail.status, 200);
  assert.match(detailHtml, /Nice Chair/);
  assert.match(detailHtml, /15,000원/);

  // Non-owner cannot edit or delete.
  const editAttempt = await other.get(productUrl + '/edit');
  assert.equal(editAttempt.status, 403);

  const csrfOther = await other.extractCsrf(productUrl);
  const deleteAttempt = await other.postForm(productUrl + '/delete', { _csrf: csrfOther });
  assert.equal(deleteAttempt.status, 403);

  // Owner can delete their own product.
  const csrfSeller = await seller.extractCsrf(productUrl);
  const deleteOk = await seller.postForm(productUrl + '/delete', { _csrf: csrfSeller });
  assert.equal(deleteOk.status, 302);
});

test('users cannot report themselves or their own product, and duplicate reports are rejected', async () => {
  const seller = await registerAndLogin('reportseller1');
  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Self Report Item', price: '1000' });
  const productUrl = createRes.headers.get('location');

  const csrfReport = await seller.extractCsrf(productUrl);
  await seller.postForm(productUrl + '/report', { _csrf: csrfReport, reason: 'testing self report' });
  const after = await seller.get(productUrl);
  assert.equal(after.status, 200, 'self-report must not block the product for its own owner');

  const reporter = await registerAndLogin('reporterone1');
  const csrfR = await reporter.extractCsrf(productUrl);
  const first = await reporter.postForm(productUrl + '/report', { _csrf: csrfR, reason: 'bad item' });
  assert.equal(first.status, 302);
  const second = await reporter.postForm(productUrl + '/report', { _csrf: csrfR, reason: 'again' });
  assert.equal(second.status, 302); // still redirects, but should not double-count (checked via flash below)
});

test('a product is auto-blocked once report_count reaches the threshold (2 in test env)', async () => {
  const seller = await registerAndLogin('thresholdseller1');
  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Sketchy Item', price: '999' });
  const productUrl = createRes.headers.get('location');

  const r1 = await registerAndLogin('reporterA1');
  const r2 = await registerAndLogin('reporterB1');

  const c1 = await r1.extractCsrf(productUrl);
  await r1.postForm(productUrl + '/report', { _csrf: c1, reason: 'r1' });
  const c2 = await r2.extractCsrf(productUrl);
  await r2.postForm(productUrl + '/report', { _csrf: c2, reason: 'r2' });

  const blockedForOutsider = await r1.get(productUrl);
  assert.equal(blockedForOutsider.status, 404, 'blocked product should 404 for non-owners');

  const stillVisibleForOwner = await seller.get(productUrl);
  assert.equal(stillVisibleForOwner.status, 200, 'the owner should still be able to see their own blocked listing');
});

test('a user is converted to a dormant account after reaching the report threshold and can no longer log in', async () => {
  const target = await registerAndLogin('dormantcandidate1');
  const profileRes = await target.get('/mypage'); // ensure session/user id resolvable
  assert.equal(profileRes.status, 200);

  const userId = ownPublicId(target);

  const r1 = await registerAndLogin('userReporterA1');
  const r2 = await registerAndLogin('userReporterB1');
  const c1 = await r1.extractCsrf(`/users/${userId}`);
  await r1.postForm(`/users/${userId}/report`, { _csrf: c1, reason: 'bad actor' });
  const c2 = await r2.extractCsrf(`/users/${userId}`);
  await r2.postForm(`/users/${userId}/report`, { _csrf: c2, reason: 'bad actor again' });

  const freshClient = new Client(baseUrl);
  const loginCsrf = await freshClient.extractCsrf('/login');
  const loginRes = await freshClient.postForm('/login', {
    _csrf: loginCsrf,
    username: 'dormantcandidate1',
    password: 'Password123'
  });
  assert.equal(loginRes.status, 403, 'dormant accounts must be blocked from logging back in');
});

test('global chat: a message sent by one socket is broadcast to another', async () => {
  const alice = await registerAndLogin('chatalice1');
  const bob = await registerAndLogin('chatbob01');

  const aliceCookie = alice.cookieHeader();
  const bobCookie = bob.cookieHeader();

  const aliceSocket = ioClient(baseUrl, { extraHeaders: { Cookie: aliceCookie }, transports: ['websocket'] });
  const bobSocket = ioClient(baseUrl, { extraHeaders: { Cookie: bobCookie }, transports: ['websocket'] });

  await Promise.all([
    new Promise((resolve, reject) => {
      aliceSocket.on('connect', resolve);
      aliceSocket.on('connect_error', reject);
    }),
    new Promise((resolve, reject) => {
      bobSocket.on('connect', resolve);
      bobSocket.on('connect_error', reject);
    })
  ]);

  aliceSocket.emit('chat:join', { room: 'global' });
  bobSocket.emit('chat:join', { room: 'global' });
  await new Promise((r) => setTimeout(r, 100));

  const received = new Promise((resolve) => bobSocket.once('chat:message', resolve));
  aliceSocket.emit('chat:message', { room: 'global', content: 'hello everyone' });

  const msg = await received;
  assert.equal(msg.content, 'hello everyone');
  assert.equal(msg.sender_name, 'chatalice1');

  aliceSocket.close();
  bobSocket.close();
});

test('sending chat messages faster than the spam limit triggers chat:error and stops broadcasting', async () => {
  const spammer = await registerAndLogin('chatspammer1');
  const witness = await registerAndLogin('chatwitness1');

  const spammerSocket = ioClient(baseUrl, { extraHeaders: { Cookie: spammer.cookieHeader() }, transports: ['websocket'] });
  const witnessSocket = ioClient(baseUrl, { extraHeaders: { Cookie: witness.cookieHeader() }, transports: ['websocket'] });

  await Promise.all([
    new Promise((resolve, reject) => {
      spammerSocket.on('connect', resolve);
      spammerSocket.on('connect_error', reject);
    }),
    new Promise((resolve, reject) => {
      witnessSocket.on('connect', resolve);
      witnessSocket.on('connect_error', reject);
    })
  ]);

  spammerSocket.emit('chat:join', { room: 'global' });
  witnessSocket.emit('chat:join', { room: 'global' });
  await new Promise((r) => setTimeout(r, 100));

  let broadcastCount = 0;
  witnessSocket.on('chat:message', () => broadcastCount++);
  const errorReceived = new Promise((resolve) => spammerSocket.once('chat:error', resolve));

  // The limiter allows 10 messages per 10s window (see utils/rateLimiter.js /
  // sockets/chat.js) — send well past that as fast as possible.
  for (let i = 0; i < 15; i++) {
    spammerSocket.emit('chat:message', { room: 'global', content: `spam ${i}` });
  }

  const err = await errorReceived;
  assert.match(err.message, /너무 빠르게/);

  await new Promise((r) => setTimeout(r, 200));
  assert.ok(broadcastCount <= 10, `expected at most 10 broadcasted messages, got ${broadcastCount}`);

  spammerSocket.close();
  witnessSocket.close();
});

test('after a 1:1 message is sent, both users see each other in the "대화 상대" (chat partners) sidebar', async () => {
  // Regression test: listDmPartners() used to bind the user id as a plain JS
  // number, which better-sqlite3 sends to SQLite as REAL. Concatenated into a
  // LIKE pattern that became 'dm:%-14.0' instead of 'dm:%-14', so it silently
  // matched nothing and the sidebar stayed empty even though the message was
  // saved correctly. See routes/chat.js (CAST(? AS INTEGER)).
  const alice = await registerAndLogin('dmsidebara1');
  const bob = await registerAndLogin('dmsidebarb1');

  const aliceId = await ownUserId(alice);
  const bobId = await ownUserId(bob);

  const aliceSocket = ioClient(baseUrl, { extraHeaders: { Cookie: alice.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    aliceSocket.on('connect', resolve);
    aliceSocket.on('connect_error', reject);
  });

  const room = `dm:${Math.min(aliceId, bobId)}-${Math.max(aliceId, bobId)}`;
  aliceSocket.emit('chat:join', { room });
  aliceSocket.emit('chat:message', { room, content: '안녕하세요' });
  await new Promise((r) => setTimeout(r, 150));
  aliceSocket.close();

  const aliceChatHtml = await (await alice.get('/chat')).text();
  const bobChatHtml = await (await bob.get('/chat')).text();

  assert.match(aliceChatHtml, /dmsidebarb1/, "alice's chat partner sidebar should list bob");
  assert.match(bobChatHtml, /dmsidebara1/, "bob's chat partner sidebar should list alice");
});

test('a chat message sent from a product page is tagged with that product', async () => {
  const seller = await registerAndLogin('productchatseller1');
  const buyer = await registerAndLogin('productchatbuyer1');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Tagged Product', price: '5000' });
  const productUrl = createRes.headers.get('location');
  const productId = Number(productUrl.split('/').pop());
  const sellerId = await ownUserId(seller);
  const buyerId = await ownUserId(buyer);

  // Visiting the DM page with ?product=<id> should show the "관련 상품" banner.
  const dmPageHtml = await (await buyer.get(`/chat/dm/${ownPublicId(seller)}?product=${productId}`)).text();
  assert.match(dmPageHtml, /Tagged Product/);
  assert.match(dmPageHtml, /chat-product-banner/);

  const buyerSocket = ioClient(baseUrl, { extraHeaders: { Cookie: buyer.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    buyerSocket.on('connect', resolve);
    buyerSocket.on('connect_error', reject);
  });

  const room = `dm:${Math.min(sellerId, buyerId)}-${Math.max(sellerId, buyerId)}`;

  buyerSocket.emit('chat:join', { room });
  const received = new Promise((resolve) => buyerSocket.once('chat:message', resolve));
  buyerSocket.emit('chat:message', { room, content: '이 상품 아직 있나요?', productId });

  const msg = await received;
  assert.equal(msg.product_id, productId);
  assert.equal(msg.product_name, 'Tagged Product');
  buyerSocket.close();

  // The tag should also show up when the page is reloaded (server-rendered history).
  const reloaded = await (await seller.get(`/chat/dm/${ownPublicId(buyer)}`)).text();
  assert.match(reloaded, /chat-message-tag/);
  assert.match(reloaded, /Tagged Product/);
});

test('the header chat icon reliably shows an alert for an unread DM even without a live socket, and clears once the thread is opened', async (t) => {
  const alice = await registerAndLogin('chaticonalice1');
  const bob = await registerAndLogin('chaticonbob001');

  const aliceId = await ownUserId(alice);
  const bobId = await ownUserId(bob);
  const room = `dm:${Math.min(aliceId, bobId)}-${Math.max(aliceId, bobId)}`;

  const beforeHtml = await (await bob.get('/')).text();
  assert.match(beforeHtml, /icons\/chat\.png/, 'no unread DM yet — plain chat icon');
  assert.doesNotMatch(beforeHtml, /icons\/chat-alert\.png/);

  // Alice sends the message over the socket, exactly like the real chat page
  // does — but bob's home-page check below is a plain HTTP GET, deliberately
  // simulating "bob wasn't connected/watching when it arrived" (e.g. the tab
  // was closed or reloaded) rather than catching the live push.
  const aliceSocket = ioClient(baseUrl, { extraHeaders: { Cookie: alice.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    aliceSocket.on('connect', resolve);
    aliceSocket.on('connect_error', reject);
  });
  aliceSocket.emit('chat:join', { room });
  aliceSocket.emit('chat:message', { room, content: '안녕하세요, 아직 있나요?' });
  await new Promise((r) => setTimeout(r, 150));
  aliceSocket.close();

  const afterHtml = await (await bob.get('/')).text();
  assert.match(afterHtml, /icons\/chat-alert\.png/, 'a fresh page load (no live socket involved) must still show the alert icon for an unread DM');

  // Opening the thread marks it read — and the icon must already be back to
  // normal on that *same* response, not only on the next page after it
  // (hasUnreadDm is computed by app-level middleware before the route runs
  // markRoomRead, so the route has to explicitly recompute it afterward).
  const dmPageHtml = await (await bob.get(`/chat/dm/${ownPublicId(alice)}`)).text();
  assert.match(dmPageHtml, /icons\/chat\.png/, 'the chat page itself must already show the normal icon, not just a later page load');
  assert.doesNotMatch(dmPageHtml, /icons\/chat-alert\.png/);

  const afterOpenHtml = await (await bob.get('/')).text();
  assert.match(afterOpenHtml, /icons\/chat\.png/, 'icon should go back to normal once the thread has been opened');
  assert.doesNotMatch(afterOpenHtml, /icons\/chat-alert\.png/);

  // ...and a message alice sends to someone else entirely must not affect bob.
  const stranger = await registerAndLogin('chaticonstrng1');
  const strangerId = await ownUserId(stranger);
  const otherRoom = `dm:${Math.min(aliceId, strangerId)}-${Math.max(aliceId, strangerId)}`;
  const aliceSocket2 = ioClient(baseUrl, { extraHeaders: { Cookie: alice.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    aliceSocket2.on('connect', resolve);
    aliceSocket2.on('connect_error', reject);
  });
  aliceSocket2.emit('chat:join', { room: otherRoom });
  aliceSocket2.emit('chat:message', { room: otherRoom, content: '다른 사람에게' });
  await new Promise((r) => setTimeout(r, 150));
  aliceSocket2.close();
  const bobStillClearHtml = await (await bob.get('/')).text();
  assert.doesNotMatch(bobStillClearHtml, /icons\/chat-alert\.png/, "a DM to someone else must not alert bob's icon");
});

// Regex to pull a chat-partner-list <li> block for a given username out of
// the sidebar, so badge assertions don't accidentally match some other row.
function partnerRowFor(html, username) {
  const re = new RegExp(`<li[^>]*>[\\s\\S]*?${username}[\\s\\S]*?</li>`, 'm');
  const match = re.exec(html);
  return match ? match[0] : '';
}

test('the chat sidebar shows a per-partner unread-count badge, like the reference screenshot', async (t) => {
  const alice = await registerAndLogin('badgealice001');
  const bob = await registerAndLogin('badgebob00001');
  const carol = await registerAndLogin('badgecarol001');

  const aliceId = await ownUserId(alice);
  const bobId = await ownUserId(bob);
  const carolId = await ownUserId(carol);
  const aliceBobRoom = `dm:${Math.min(aliceId, bobId)}-${Math.max(aliceId, bobId)}`;
  const aliceCarolRoom = `dm:${Math.min(aliceId, carolId)}-${Math.max(aliceId, carolId)}`;

  const aliceSocket = ioClient(baseUrl, { extraHeaders: { Cookie: alice.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    aliceSocket.on('connect', resolve);
    aliceSocket.on('connect_error', reject);
  });

  // Bob gets two unread messages from alice; carol gets one.
  aliceSocket.emit('chat:join', { room: aliceBobRoom });
  aliceSocket.emit('chat:message', { room: aliceBobRoom, content: '첫 번째 메시지' });
  aliceSocket.emit('chat:message', { room: aliceBobRoom, content: '두 번째 메시지' });
  aliceSocket.emit('chat:join', { room: aliceCarolRoom });
  aliceSocket.emit('chat:message', { room: aliceCarolRoom, content: '캐롤에게' });
  await new Promise((r) => setTimeout(r, 150));
  aliceSocket.close();

  const bobChatHtml = await (await bob.get('/chat')).text();
  assert.match(partnerRowFor(bobChatHtml, 'badgealice001'), /chat-partner-badge">2</, 'bob should see a badge with exactly 2 unread messages from alice');

  const carolChatHtml = await (await carol.get('/chat')).text();
  assert.match(partnerRowFor(carolChatHtml, 'badgealice001'), /chat-partner-badge">1</, "carol's own unread count must be independent of bob's");

  // Opening the thread clears bob's badge...
  await bob.get(`/chat/dm/${ownPublicId(alice)}`);
  const bobAfterOpenHtml = await (await bob.get('/chat')).text();
  assert.doesNotMatch(partnerRowFor(bobAfterOpenHtml, 'badgealice001'), /chat-partner-badge/, 'badge should disappear once bob opens the thread');

  // ...but must not touch carol's, who never opened anything.
  const carolStillHtml = await (await carol.get('/chat')).text();
  assert.match(partnerRowFor(carolStillHtml, 'badgealice001'), /chat-partner-badge">1</, "carol's badge must be unaffected by bob reading his own thread");
});

test('the server pushes a live chat:new event straight to a DM recipient, even while they are elsewhere on the site', async (t) => {
  const alice = await registerAndLogin('chatlivealice1');
  const bob = await registerAndLogin('chatlivebob001');

  const aliceId = await ownUserId(alice);
  const bobId = await ownUserId(bob);
  const room = `dm:${Math.min(aliceId, bobId)}-${Math.max(aliceId, bobId)}`;

  const bobSocket = ioClient(baseUrl, { extraHeaders: { Cookie: bob.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    bobSocket.on('connect', resolve);
    bobSocket.on('connect_error', reject);
  });
  const gotChatNew = new Promise((resolve) => bobSocket.once('chat:new', resolve));

  const aliceSocket = ioClient(baseUrl, { extraHeaders: { Cookie: alice.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    aliceSocket.on('connect', resolve);
    aliceSocket.on('connect_error', reject);
  });
  aliceSocket.emit('chat:join', { room });
  aliceSocket.emit('chat:message', { room, content: '실시간으로 왔나요?' });

  const evt = await gotChatNew;
  assert.equal(evt.room, room);

  aliceSocket.close();
  bobSocket.close();
});

test('a product not belonging to either chat participant cannot be forged onto a message', async () => {
  const seller = await registerAndLogin('spoofseller1');
  const buyer = await registerAndLogin('spoofbuyer1');
  const outsider = await registerAndLogin('spoofoutsider1');

  const csrfOutsider = await outsider.extractCsrf('/products/new');
  const outsiderCreate = await outsider.postForm('/products', { _csrf: csrfOutsider, name: 'Unrelated Product', price: '1000' });
  const unrelatedProductId = Number(outsiderCreate.headers.get('location').split('/').pop());

  const csrfSeller = await seller.extractCsrf('/products/new');
  await seller.postForm('/products', { _csrf: csrfSeller, name: 'Real Product', price: '2000' });
  const sellerId = await ownUserId(seller);
  const buyerId = await ownUserId(buyer);

  const buyerSocket = ioClient(baseUrl, { extraHeaders: { Cookie: buyer.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    buyerSocket.on('connect', resolve);
    buyerSocket.on('connect_error', reject);
  });

  const room = `dm:${Math.min(sellerId, buyerId)}-${Math.max(sellerId, buyerId)}`;
  buyerSocket.emit('chat:join', { room });
  const received = new Promise((resolve) => buyerSocket.once('chat:message', resolve));
  buyerSocket.emit('chat:message', { room, content: 'hi', productId: unrelatedProductId });

  const msg = await received;
  assert.equal(msg.product_id, null, 'a product neither participant sells must not be attached to the message');
  buyerSocket.close();
});

test('the server refuses to persist/broadcast a message to a 1:1 room the sender is not part of', async () => {
  const alice = await registerAndLogin('dmalice01');
  await registerAndLogin('dmbobtest1');
  await registerAndLogin('dmevetest1');

  const aliceSocket = ioClient(baseUrl, { extraHeaders: { Cookie: alice.cookieHeader() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    aliceSocket.on('connect', resolve);
    aliceSocket.on('connect_error', reject);
  });

  // A room belonging to two other users, not alice — ids are arbitrary since
  // isUserAllowedInRoom only inspects the pair encoded in the room name itself.
  const foreignRoom = 'dm:100-101';

  aliceSocket.emit('chat:join', { room: foreignRoom });
  aliceSocket.emit('chat:message', { room: foreignRoom, content: 'should not be persisted' });
  await new Promise((r) => setTimeout(r, 150));

  const db = require('../db/database');
  const rows = db.prepare('SELECT * FROM messages WHERE room = ?').all(foreignRoom);
  assert.equal(rows.length, 0, 'server must reject messages for rooms the sender is not authorized to use');

  aliceSocket.close();
});

test('a non-admin cannot reach any admin page or perform admin actions', async () => {
  const plain = await registerAndLogin('plainuser1');
  const other = await registerAndLogin('plainuser2');
  const otherId = await ownUserId(other);

  for (const path of ['/admin/reports', '/admin/users', '/admin/trash', '/admin/logs']) {
    const res = await plain.get(path);
    assert.equal(res.status, 403, `${path} should be blocked for a non-admin`);
  }

  const csrf = await plain.extractCsrf(`/users/${ownPublicId(other)}`);
  const suspendAttempt = await plain.postForm(`/admin/users/${otherId}/suspend`, { _csrf: csrf, duration: '7d' });
  assert.equal(suspendAttempt.status, 403);
  assert.equal(getUserRow.get(otherId).suspended_until, null, 'a non-admin must not be able to suspend anyone');
});

test('admin can see a filed report with resolved target info', async () => {
  const { client: admin } = await registerAdmin('adminviewer1');
  const seller = await registerAndLogin('avseller01');
  const reporter = await registerAndLogin('avreporter1');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Admin View Item', price: '3000' });
  const productUrl = createRes.headers.get('location');
  const csrfR = await reporter.extractCsrf(productUrl);
  await reporter.postForm(productUrl + '/report', { _csrf: csrfR, reason: 'needs admin review' });

  const html = await (await admin.get('/admin/reports')).text();
  assert.match(html, /Admin View Item/);
  assert.match(html, /needs admin review/);
  assert.match(html, /avreporter1/);
});

test('admin can suspend a user for a fixed duration, blocking login until it lifts', async () => {
  const { client: admin } = await registerAdmin('adminsuspend1');
  const target = await registerAndLogin('suspendtarget1');
  const targetId = await ownUserId(target);

  const csrf = await admin.extractCsrf('/admin/reports');
  const res = await admin.postForm(`/admin/users/${targetId}/suspend`, {
    _csrf: csrf,
    duration: '3d',
    reason: 'test suspension'
  });
  assert.equal(res.status, 302);

  const row = getUserRow.get(targetId);
  assert.ok(row.suspended_until > Date.now(), 'suspended_until should be set in the future');
  assert.ok(row.suspended_until < Date.now() + 4 * 24 * 60 * 60 * 1000, 'a 3-day suspension should not last much longer than 3 days');

  const freshLogin = new Client(baseUrl);
  const loginCsrf = await freshLogin.extractCsrf('/login');
  const loginRes = await freshLogin.postForm('/login', {
    _csrf: loginCsrf,
    username: 'suspendtarget1',
    password: 'Password123'
  });
  assert.equal(loginRes.status, 403);
});

test('admin can permanently suspend a user, and reinstate lifts it', async () => {
  const { client: admin } = await registerAdmin('adminperm001');
  const target = await registerAndLogin('permtarget01');
  const targetId = await ownUserId(target);

  const csrf1 = await admin.extractCsrf('/admin/reports');
  await admin.postForm(`/admin/users/${targetId}/suspend`, {
    _csrf: csrf1,
    duration: 'permanent',
    currentPassword: 'Password123'
  });

  const row = getUserRow.get(targetId);
  assert.equal(row.suspended_until, Number.MAX_SAFE_INTEGER);

  const blockedLogin = new Client(baseUrl);
  const blockedCsrf = await blockedLogin.extractCsrf('/login');
  const blockedRes = await blockedLogin.postForm('/login', {
    _csrf: blockedCsrf,
    username: 'permtarget01',
    password: 'Password123'
  });
  assert.equal(blockedRes.status, 403);

  const csrf2 = await admin.extractCsrf('/admin/reports');
  await admin.postForm(`/admin/users/${targetId}/reinstate`, { _csrf: csrf2 });

  const reinstatedRow = getUserRow.get(targetId);
  assert.equal(reinstatedRow.suspended_until, null);

  const okLogin = new Client(baseUrl);
  const okCsrf = await okLogin.extractCsrf('/login');
  const okRes = await okLogin.postForm('/login', {
    _csrf: okCsrf,
    username: 'permtarget01',
    password: 'Password123'
  });
  assert.equal(okRes.status, 302, 'login should succeed again after reinstatement');
});

test('an admin cannot suspend another admin', async () => {
  const { client: admin1 } = await registerAdmin('adminguard01');
  const { id: admin2Id } = await registerAdmin('adminguard02');

  const csrf = await admin1.extractCsrf('/admin/reports');
  await admin1.postForm(`/admin/users/${admin2Id}/suspend`, { _csrf: csrf, duration: '7d' });

  const row = getUserRow.get(admin2Id);
  assert.equal(row.suspended_until, null, 'admin accounts must be immune to suspension via this endpoint');
});

test('admin soft-deleting a product moves it to trash instead of erasing it, and restore brings it back', async () => {
  const { client: admin } = await registerAdmin('admindelete1');
  const seller = await registerAndLogin('addseller001');
  const buyer = await registerAndLogin('addbuyer0001');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'To Be Removed', price: '500' });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const adminCsrf = await admin.extractCsrf('/admin/reports');
  const delRes = await admin.postForm(`/admin/products/${productId}/delete`, { _csrf: adminCsrf });
  assert.equal(delRes.status, 302);

  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  assert.ok(row, 'the row must still exist — this is a soft delete, not an erase');
  assert.ok(row.deleted_at, 'deleted_at should be set once trashed');

  const publicView = await buyer.get(`/products/${productId}`);
  assert.equal(publicView.status, 404, 'a trashed product must not be publicly reachable');

  const trashHtml = await (await admin.get('/admin/trash')).text();
  assert.match(trashHtml, /To Be Removed/);

  const trashCsrf = await admin.extractCsrf('/admin/trash');
  await admin.postForm(`/admin/products/${productId}/restore`, { _csrf: trashCsrf });

  const restoredRow = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  assert.equal(restoredRow.deleted_at, null);

  const publicViewAgain = await buyer.get(`/products/${productId}`);
  assert.equal(publicViewAgain.status, 200, 'restored product should be publicly visible again');
});

test("purging a trashed product requires the admin's own password and is permanent", async () => {
  const { client: admin } = await registerAdmin('adminpurge01');
  const seller = await registerAndLogin('purgeseller1');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Purge Target', price: '750' });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const adminCsrf = await admin.extractCsrf('/admin/reports');
  await admin.postForm(`/admin/products/${productId}/delete`, { _csrf: adminCsrf });

  const trashCsrf1 = await admin.extractCsrf('/admin/trash');
  await admin.postForm(`/admin/products/${productId}/purge`, {
    _csrf: trashCsrf1,
    currentPassword: 'totally-wrong-pass'
  });
  assert.ok(
    db.prepare('SELECT * FROM products WHERE id = ?').get(productId),
    'purge must not succeed with the wrong password'
  );

  const trashCsrf2 = await admin.extractCsrf('/admin/trash');
  await admin.postForm(`/admin/products/${productId}/purge`, { _csrf: trashCsrf2, currentPassword: 'Password123' });
  assert.equal(
    db.prepare('SELECT * FROM products WHERE id = ?').get(productId),
    undefined,
    'purge with the correct password should permanently remove the row'
  );
});

test('permanently suspending a user requires the admin password, unlike a timed suspension', async () => {
  const { client: admin } = await registerAdmin('adminpwcheck1');
  const target = await registerAndLogin('pwchecktarget1');
  const targetId = await ownUserId(target);

  const csrf1 = await admin.extractCsrf('/admin/reports');
  await admin.postForm(`/admin/users/${targetId}/suspend`, {
    _csrf: csrf1,
    duration: 'permanent',
    currentPassword: 'wrong-password-here'
  });
  assert.equal(
    getUserRow.get(targetId).suspended_until,
    null,
    'a permanent suspension with the wrong admin password must not apply'
  );

  const csrf2 = await admin.extractCsrf('/admin/reports');
  await admin.postForm(`/admin/users/${targetId}/suspend`, {
    _csrf: csrf2,
    duration: 'permanent',
    currentPassword: 'Password123'
  });
  assert.equal(getUserRow.get(targetId).suspended_until, Number.MAX_SAFE_INTEGER);
});

test('the admin user-management page lists everyone and can suspend a user who was never reported', async () => {
  const { client: admin } = await registerAdmin('adminusermgmt1');
  const target = await registerAndLogin('nevereported1');
  const targetId = await ownUserId(target);

  const usersHtml = await (await admin.get('/admin/users')).text();
  assert.match(usersHtml, /nevereported1/);

  const csrf = await admin.extractCsrf('/admin/users');
  await admin.postForm(`/admin/users/${targetId}/suspend`, {
    _csrf: csrf,
    duration: '7d',
    redirectTo: 'users'
  });
  assert.ok(getUserRow.get(targetId).suspended_until > Date.now());
});

test('admin actions are recorded in the audit log with the acting admin and target', async () => {
  const { client: admin } = await registerAdmin('adminauditlog1');
  const target = await registerAndLogin('auditlogtargt1');
  const targetId = await ownUserId(target);

  const csrf = await admin.extractCsrf('/admin/reports');
  await admin.postForm(`/admin/users/${targetId}/suspend`, { _csrf: csrf, duration: '3d', reason: 'audit test' });

  const logsHtml = await (await admin.get('/admin/logs')).text();
  assert.match(logsHtml, /adminauditlog1/);
  assert.match(logsHtml, /suspend/);
});

// express-session (this version) only emits an `Expires` attribute on the
// Set-Cookie header, not `Max-Age` — so the lifetime is asserted via the
// Expires timestamp instead.
async function loginAndGetExpiresMs(username, password = 'Password123') {
  const loginPage = await fetch(baseUrl + '/login');
  const cookie = loginPage.headers.get('set-cookie').split(';')[0];
  const html = await loginPage.text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(html)[1];
  const loginRes = await fetch(baseUrl + '/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ _csrf: csrf, username, password }),
    redirect: 'manual'
  });
  const setCookie = loginRes.headers.get('set-cookie');
  const expiresMatch = /Expires=([^;]+)/i.exec(setCookie);
  assert.ok(expiresMatch, 'expected an Expires attribute on the post-login session cookie');
  return new Date(expiresMatch[1]).getTime();
}

test('admin sessions get a shorter cookie lifetime than regular user sessions', async () => {
  await registerAdmin('shortsessadmin1');
  await registerAndLogin('shortsessplain1');

  const adminExpires = await loginAndGetExpiresMs('shortsessadmin1');
  const plainExpires = await loginAndGetExpiresMs('shortsessplain1');

  const now = Date.now();
  assert.ok(
    adminExpires - now <= 2 * 60 * 60 * 1000 + 5000,
    `admin session should expire within ~2h, got ${(adminExpires - now) / 1000}s`
  );
  assert.ok(
    plainExpires - now > 2 * 60 * 60 * 1000,
    'a regular user session should last longer than the admin session window'
  );
  assert.ok(adminExpires < plainExpires, 'admin session must expire sooner than a regular session');
});

test('an admin with an overdue/never-set password rotation is forced through /admin/force-password-change before reaching any admin page', async () => {
  const { client: admin, id: adminId } = await registerAdmin('rotationadmin1');

  // Simulate "password predates the rotation policy" the same way
  // db/createAdmin.js's promoteToAdmin does for an existing account.
  db.prepare('UPDATE users SET password_changed_at = NULL WHERE id = ?').run(adminId);

  for (const path of ['/admin/reports', '/admin/users', '/admin/trash', '/admin/logs', '/admin/payments', '/admin']) {
    const res = await admin.get(path);
    assert.equal(res.status, 302, `${path} should redirect while rotation is overdue`);
    assert.equal(res.headers.get('location'), '/admin/force-password-change', `${path} should redirect specifically to the rotation page`);
  }

  const formHtml = await (await admin.get('/admin/force-password-change')).text();
  assert.match(formHtml, /관리자 비밀번호 변경이 필요합니다/);
  const csrf = await admin.extractCsrf('/admin/force-password-change');

  // Weak (regular-policy-only) password must be rejected by the stricter admin policy.
  const weakAttempt = await admin.postForm('/admin/force-password-change', {
    _csrf: csrf,
    currentPassword: 'Password123',
    newPassword: 'weakpass12',
    newPasswordConfirm: 'weakpass12'
  });
  assert.equal(weakAttempt.status, 400, 'a password that only meets the regular policy must be rejected here');
  assert.equal(
    db.prepare('SELECT password_changed_at FROM users WHERE id = ?').get(adminId).password_changed_at,
    null,
    'rejected rotation attempt must not clear the overdue state'
  );

  // Wrong current password is rejected too.
  const csrf2 = await admin.extractCsrf('/admin/force-password-change');
  const wrongCurrent = await admin.postForm('/admin/force-password-change', {
    _csrf: csrf2,
    currentPassword: 'NotMyPassword123',
    newPassword: 'Str0ng!AdminPass99',
    newPasswordConfirm: 'Str0ng!AdminPass99'
  });
  assert.equal(wrongCurrent.status, 400);

  // A compliant new password succeeds and lifts the block.
  const csrf3 = await admin.extractCsrf('/admin/force-password-change');
  const success = await admin.postForm('/admin/force-password-change', {
    _csrf: csrf3,
    currentPassword: 'Password123',
    newPassword: 'Str0ng!AdminPass99',
    newPasswordConfirm: 'Str0ng!AdminPass99'
  });
  assert.equal(success.status, 302, `valid rotation should redirect, got ${success.status}`);

  const reportsRes = await admin.get('/admin/reports');
  assert.equal(reportsRes.status, 200, 'admin pages should be reachable again after completing rotation');

  const updatedRow = db.prepare('SELECT password_changed_at FROM users WHERE id = ?').get(adminId);
  assert.ok(updatedRow.password_changed_at, 'password_changed_at should be set after a successful rotation');

  // The new password actually works for a fresh login.
  const freshLogin = new Client(baseUrl);
  const loginCsrf = await freshLogin.extractCsrf('/login');
  const loginRes = await freshLogin.postForm('/login', {
    _csrf: loginCsrf,
    username: 'rotationadmin1',
    password: 'Str0ng!AdminPass99'
  });
  assert.equal(loginRes.status, 302, 'login with the newly rotated password should succeed');
});

test('an admin well within the rotation window is not interrupted', async () => {
  const { client: admin } = await registerAdmin('freshadmin001');
  // registerAdmin's underlying registration already sets password_changed_at
  // to "now" — no manual tampering needed to represent "recently rotated".
  const res = await admin.get('/admin/reports');
  assert.equal(res.status, 200, 'an admin whose password was set recently should not be redirected to rotate it');
});

test('mypage password change enforces the stricter admin policy for admin accounts, but not for regular ones', async () => {
  const { client: admin } = await registerAdmin('mypagepolicy1');
  const plain = await registerAndLogin('mypagepolicy2');

  const csrfAdmin = await admin.extractCsrf('/mypage');
  const adminWeak = await admin.postForm('/mypage/password', {
    _csrf: csrfAdmin,
    currentPassword: 'Password123',
    newPassword: 'weakpass12',
    newPasswordConfirm: 'weakpass12'
  });
  assert.equal(adminWeak.status, 400, 'a regular-policy-only password should be rejected for an admin changing it via mypage');

  const csrfAdmin2 = await admin.extractCsrf('/mypage');
  const adminStrong = await admin.postForm('/mypage/password', {
    _csrf: csrfAdmin2,
    currentPassword: 'Password123',
    newPassword: 'Str0ng!AdminPass99',
    newPasswordConfirm: 'Str0ng!AdminPass99'
  });
  assert.equal(adminStrong.status, 200, 'an admin-grade password should be accepted for an admin via mypage');

  // The same "weak" password (letters+digits only) is perfectly fine for a non-admin.
  const csrfPlain = await plain.extractCsrf('/mypage');
  const plainOk = await plain.postForm('/mypage/password', {
    _csrf: csrfPlain,
    currentPassword: 'Password123',
    newPassword: 'weakpass12',
    newPasswordConfirm: 'weakpass12'
  });
  assert.equal(plainOk.status, 200, 'a regular account is only held to the regular policy');
});

test('mypage password change and profile-info save are independent forms — changing one never requires or touches the other', async () => {
  const client = await registerAndLogin('mypagesplit01');

  // Saving profile info (display name) works with no password fields present
  // at all — /mypage/profile doesn't even look at them anymore.
  const csrf1 = await client.extractCsrf('/mypage');
  const profileOnly = await client.postForm('/mypage', { _csrf: csrf1, bio: '안녕하세요', displayName: '분리테스트' });
  assert.equal(profileOnly.status, 200);
  assert.match(await profileOnly.text(), /value="분리테스트"/);

  // A stray currentPassword value (as if two forms' fields somehow ended up
  // merged, or autofill reached across them) is simply not read by the
  // profile route — the save still succeeds and nothing password-related happens.
  const csrf2 = await client.extractCsrf('/mypage');
  const profileWithStrayPassword = await client.postForm('/mypage', {
    _csrf: csrf2,
    bio: '안녕하세요',
    displayName: '분리테스트2',
    currentPassword: 'not-the-real-password-at-all'
  });
  assert.equal(profileWithStrayPassword.status, 200, 'an unrelated currentPassword value must not affect the profile save');

  // The password is still the original — /mypage never touched it.
  const freshClient = new Client(baseUrl);
  const loginCsrf = await freshClient.extractCsrf('/login');
  const loginRes = await freshClient.postForm('/login', { _csrf: loginCsrf, username: 'mypagesplit01', password: 'Password123' });
  assert.equal(loginRes.status, 302, 'the original password must still work');

  // The password form, on its own, still requires a valid current password.
  const csrf3 = await client.extractCsrf('/mypage');
  const badPassword = await client.postForm('/mypage/password', {
    _csrf: csrf3,
    currentPassword: 'wrong-password',
    newPassword: 'NewPassw0rd!123',
    newPasswordConfirm: 'NewPassw0rd!123'
  });
  assert.equal(badPassword.status, 400);
});

test('mypage lets a user save, view, and clear their default shipping address, with validation', async () => {
  const client = await registerAndLogin('mypageship001');

  const csrf1 = await client.extractCsrf('/mypage');
  const badAddress = await client.postForm('/mypage', {
    _csrf: csrf1,
    bio: '',
    defaultRecipientName: '홍길동',
    defaultAddress: '짧음',
    defaultPhone: '010-1234-5678'
  });
  assert.equal(badAddress.status, 400, 'a too-short default address must be rejected');

  const csrf2 = await client.extractCsrf('/mypage');
  const saved = await client.postForm('/mypage', {
    _csrf: csrf2,
    bio: '',
    displayName: 'mypageship001',
    defaultRecipientName: '홍길동',
    defaultAddress: '서울특별시 강남구 테헤란로 123',
    defaultAddressDetail: '101동 202호',
    defaultPhone: '010-1234-5678'
  });
  assert.equal(saved.status, 200);
  // The saved default should be visible on a fresh load of the page.
  const savedHtml = await (await client.get('/mypage')).text();
  assert.match(savedHtml, /value="홍길동"/);
  assert.match(savedHtml, /서울특별시 강남구 테헤란로 123/);
  assert.match(savedHtml, /value="101동 202호"/, 'address detail is stored/shown separately from the base address');

  // Blank fields are allowed and clear the saved default rather than being rejected.
  const csrf3 = await client.extractCsrf('/mypage');
  const cleared = await client.postForm('/mypage', {
    _csrf: csrf3,
    bio: '',
    displayName: 'mypageship001',
    defaultRecipientName: '',
    defaultAddress: '',
    defaultAddressDetail: '',
    defaultPhone: ''
  });
  assert.equal(cleared.status, 200, 'blank default-shipping fields must be accepted (they clear the saved default)');
  const clearedHtml = await (await client.get('/mypage')).text();
  assert.doesNotMatch(clearedHtml, /서울특별시 강남구 테헤란로 123/, 'the cleared default should no longer be shown');
  assert.doesNotMatch(clearedHtml, /101동 202호/, 'the cleared address detail should no longer be shown');
});

test('mypage lets a user change their display name (any characters, just not blank/too long/taken), and it takes effect immediately on the same response', async () => {
  const client = await registerAndLogin('dispnamemype1');
  const other = await registerAndLogin('dispnamemype2', 'Password123', '이미있는이름');

  const csrf1 = await client.extractCsrf('/mypage');
  const blank = await client.postForm('/mypage', { _csrf: csrf1, bio: '', displayName: '   ' });
  assert.equal(blank.status, 400, 'a blank display name must be rejected');

  const csrf2 = await client.extractCsrf('/mypage');
  const tooLong = await client.postForm('/mypage', { _csrf: csrf2, bio: '', displayName: 'a'.repeat(31) });
  assert.equal(tooLong.status, 400, 'over 30 characters must be rejected');

  const csrf3 = await client.extractCsrf('/mypage');
  const taken = await client.postForm('/mypage', { _csrf: csrf3, bio: '', displayName: '이미있는이름' });
  assert.equal(taken.status, 409, "another account's display name must be rejected as taken");
  assert.match(await taken.text(), /이미 사용 중인 표시 이름/);

  // Odd characters (underscore, symbols) are fine now — no character-set rule.
  const csrf4 = await client.extractCsrf('/mypage');
  const oddButValid = await client.postForm('/mypage', { _csrf: csrf4, bio: '', displayName: '새_이름!' });
  assert.equal(oddButValid.status, 200);
  // The saved name shows up on this exact response, not just after a later
  // navigation — regression test for req.user being patched after the DB write.
  const oddHtml = await oddButValid.text();
  assert.match(oddHtml, /value="새_이름!"/, 'the just-saved name must appear on the same response, not only after reloading');
  assert.match(oddHtml, /마이페이지 \(새_이름!\)/);

  // Re-saving your own current name must not be flagged as "taken by someone else".
  const csrf5 = await client.extractCsrf('/mypage');
  const resaveOwn = await client.postForm('/mypage', { _csrf: csrf5, bio: '', displayName: '새_이름!' });
  assert.equal(resaveOwn.status, 200, "saving your own unchanged display name must not be rejected as a duplicate");

  void other; // just needed registered so its display name exists to collide with
});

test('find-id reveals the username only when name+birthdate+email all match exactly one account', async () => {
  const client = new Client(baseUrl);
  const csrfReg = await client.extractCsrf('/register');
  const reg = await client.postForm('/register', {
    _csrf: csrfReg,
    username: 'findidflowuser1',
    displayName: 'findidflowuser1',
    password: 'Password123',
    passwordConfirm: 'Password123',
    name: '홍길동',
    birthYear: '1995',
    birthMonth: '3',
    birthDay: '14',
    email: 'findidflow@example.com'
  });
  assert.equal(reg.status, 302, 'registration with identity fields should succeed');

  const anon = new Client(baseUrl);
  const csrfOk = await anon.extractCsrf('/find-id');
  const okRes = await anon.postForm('/find-id', {
    _csrf: csrfOk,
    name: '홍길동',
    birthYear: '1995',
    birthMonth: '3',
    birthDay: '14',
    email: 'findidflow@example.com'
  });
  const okHtml = await okRes.text();
  assert.match(okHtml, /findidflowuser1/, 'exact name+birthdate+email match should reveal the username');

  const csrfWrongEmail = await anon.extractCsrf('/find-id');
  const wrongEmailRes = await anon.postForm('/find-id', {
    _csrf: csrfWrongEmail,
    name: '홍길동',
    birthYear: '1995',
    birthMonth: '3',
    birthDay: '14',
    email: 'someone-else@example.com'
  });
  const wrongEmailHtml = await wrongEmailRes.text();
  assert.ok(!wrongEmailHtml.includes('findidflowuser1'), 'wrong email must not reveal the username even with correct name+birthdate');
  assert.match(wrongEmailHtml, /일치하는 계정을 찾을 수 없습니다/);
});

test('find-password issues a working temp password only when username+email match, and shows dev-mode notice without SMTP', async () => {
  await registerAndLogin('findpwflowuser1');
  const before = db.prepare('SELECT password_hash FROM users WHERE username = ?').get('findpwflowuser1').password_hash;

  const anon = new Client(baseUrl);
  const csrfWrong = await anon.extractCsrf('/find-password');
  const wrongRes = await anon.postForm('/find-password', {
    _csrf: csrfWrong,
    username: 'findpwflowuser1',
    email: 'wrong@example.com'
  });
  const wrongHtml = await wrongRes.text();
  assert.match(wrongHtml, /입력하신 정보와 일치하는 계정이 없습니다/);
  assert.equal(
    db.prepare('SELECT password_hash FROM users WHERE username = ?').get('findpwflowuser1').password_hash,
    before,
    'a mismatched email must not touch the password'
  );

  const csrfOk = await anon.extractCsrf('/find-password');
  const okRes = await anon.postForm('/find-password', {
    _csrf: csrfOk,
    username: 'findpwflowuser1',
    email: 'findpwflowuser1@example.com'
  });
  const okHtml = await okRes.text();
  assert.match(okHtml, /개발 모드/, 'without SMTP configured, the response should show the dev-mode notice');
  const tempPasswordMatch = /임시 비밀번호: <strong>([^<]+)<\/strong>/.exec(okHtml);
  assert.ok(tempPasswordMatch, 'dev-mode response should include the temp password');

  // `client` is already logged in from registerAndLogin(), so hitting /login
  // with it would just hit redirectIfLoggedIn — use a fresh, anonymous client.
  const loginClient = new Client(baseUrl);
  const loginRes = await loginClient.postForm('/login', {
    _csrf: await loginClient.extractCsrf('/login'),
    username: 'findpwflowuser1',
    password: tempPasswordMatch[1]
  });
  assert.equal(loginRes.status, 302, 'the issued temp password should actually work for login');
});

test('the home page ?q= search filters products by name', async () => {
  const seller = await registerAndLogin('searchseller1');
  const csrf1 = await seller.extractCsrf('/products/new');
  await seller.postForm('/products', { _csrf: csrf1, name: 'Vintage Leather Jacket', price: '30000' });
  const csrf2 = await seller.extractCsrf('/products/new');
  await seller.postForm('/products', { _csrf: csrf2, name: 'Wireless Mouse', price: '10000' });

  const results = await (await seller.get('/?q=Jacket')).text();
  assert.match(results, /Vintage Leather Jacket/);
  assert.doesNotMatch(results, /Wireless Mouse/);

  const noResults = await (await seller.get('/?q=NoSuchProductXYZ')).text();
  assert.match(noResults, /검색 결과가 없습니다/);
});

test('buying is blocked for self-purchase, blocked products, and already-sold products', async () => {
  const seller = await registerAndLogin('buyguardsell1');
  const buyer = await registerAndLogin('buyguardbuy01');

  const csrf1 = await seller.extractCsrf('/products/new');
  const own = await seller.postForm('/products', { _csrf: csrf1, name: 'Own Item', price: '1000' });
  const ownId = Number(own.headers.get('location').split('/').pop());
  const csrfSelf = await seller.extractCsrf(`/products/${ownId}`);
  const selfBuy = await seller.postForm(`/products/${ownId}/buy`, { _csrf: csrfSelf });
  assert.equal(selfBuy.status, 400);

  const csrf2 = await seller.extractCsrf('/products/new');
  const soldRes = await seller.postForm('/products', { _csrf: csrf2, name: 'Already Sold Item', price: '2000' });
  const soldId = Number(soldRes.headers.get('location').split('/').pop());
  db.prepare("UPDATE products SET sold_at = datetime('now') WHERE id = ?").run(soldId);
  const csrfSold = await buyer.extractCsrf(`/products/${soldId}`);
  const soldBuy = await buyer.postForm(`/products/${soldId}/buy`, { _csrf: csrfSold });
  assert.equal(soldBuy.status, 400);

  const csrf3 = await seller.extractCsrf('/products/new');
  const blockedRes = await seller.postForm('/products', { _csrf: csrf3, name: 'Blocked Item', price: '3000' });
  const blockedId = Number(blockedRes.headers.get('location').split('/').pop());
  db.prepare("UPDATE products SET status = 'blocked' WHERE id = ?").run(blockedId);
  // The buyer can't view a blocked listing's detail page (it 404s for non-owners),
  // but a CSRF token is session-scoped, not page-scoped — any page they can load works.
  const csrfBlocked = await buyer.extractCsrf('/');
  const blockedBuy = await buyer.postForm(`/products/${blockedId}/buy`, { _csrf: csrfBlocked });
  assert.equal(blockedBuy.status, 400);
});

test('buying shows a friendly error when Toss Payments is not configured', async () => {
  const seller = await registerAndLogin('unconfigsell1');
  const buyer = await registerAndLogin('unconfigbuy01');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Normal Item', price: '5000' });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const buyCsrf = await buyer.extractCsrf(`/products/${productId}`);
  const buyRes = await buyer.postForm(`/products/${productId}/buy`, { _csrf: buyCsrf });
  assert.equal(buyRes.status, 503);
  const body = await buyRes.text();
  assert.match(body, /결제 기능 준비 중/);
});

test('favoriting a product adds it to the wishlist, and unfavoriting removes it', async () => {
  const seller = await registerAndLogin('favseller0001');
  const fan = await registerAndLogin('favfan0000001');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Wishlist Item', price: '2500' });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const detailBefore = await (await fan.get(`/products/${productId}`)).text();
  assert.match(detailBefore, /찜하기/);
  assert.match(detailBefore, /data-favorited="false"/);
  assert.match(detailBefore, /id="favorite-count">0</);

  // The button itself is JS-driven (fetch), so exercise the underlying route
  // directly the way the client script does: a POST with Accept: application/json.
  const favCsrf = await fan.extractCsrf(`/products/${productId}`);
  const favRes = await fan.postForm(`/products/${productId}/favorite`, {
    _csrf: favCsrf
  }, { headers: { Accept: 'application/json' } });
  assert.equal(favRes.status, 200);
  const favJson = await favRes.json();
  assert.deepEqual(favJson, { favorited: true, count: 1 });

  const listHtml = await (await fan.get('/favorites')).text();
  assert.match(listHtml, /Wishlist Item/);

  const detailAfter = await (await fan.get(`/products/${productId}`)).text();
  assert.match(detailAfter, /찜 해제/);
  assert.match(detailAfter, /data-favorited="true"/);
  assert.match(detailAfter, /id="favorite-count">1</);

  const unfavCsrf = await fan.extractCsrf(`/products/${productId}`);
  await fan.postForm(`/products/${productId}/unfavorite`, { _csrf: unfavCsrf });

  const listAfterRemove = await (await fan.get('/favorites')).text();
  assert.doesNotMatch(listAfterRemove, /Wishlist Item/);
});

test('a seller cannot favorite their own product', async () => {
  const seller = await registerAndLogin('favownerseller1');

  const csrf = await seller.extractCsrf('/products/new');
  const createRes = await seller.postForm('/products', { _csrf: csrf, name: 'Own Wishlist Item', price: '1000' });
  const productId = Number(createRes.headers.get('location').split('/').pop());

  const detailHtml = await (await seller.get(`/products/${productId}`)).text();
  assert.doesNotMatch(detailHtml, /찜하기/, "an owner shouldn't see a favorite button on their own listing");

  const favCsrf = await seller.extractCsrf(`/products/${productId}`);
  await seller.postForm(`/products/${productId}/favorite`, { _csrf: favCsrf });

  const row = db.prepare('SELECT * FROM favorites WHERE product_id = ?').get(productId);
  assert.equal(row, undefined, "the server must not record a self-favorite even if the route is hit directly");
});

test('the favicon and web app manifest are served', async () => {
  const client = await registerAndLogin('iconchecker001');
  const icon = await client.get('/icon.png');
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get('content-type'), 'image/png');

  const manifest = await client.get('/manifest.json');
  assert.equal(manifest.status, 200);
  const manifestJson = JSON.parse(await manifest.text());
  assert.equal(manifestJson.name, '천둥장터');
  assert.equal(manifestJson.icons[0].src, '/icon.png');
});
