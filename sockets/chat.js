const db = require('../db/database');
const { isUserAllowedInRoom, parseDmRoom, notificationRoom } = require('../utils/chatRoom');
const { isValidMessage } = require('../utils/validators');
const { resolveChatProduct } = require('../utils/chatProduct');
const { SlidingWindowRateLimiter } = require('../utils/rateLimiter');

// Spam guard: a single user can send at most 10 chat messages per 10 seconds,
// counted per logged-in user id (not per socket, so reconnecting doesn't reset it).
const messageRateLimiter = new SlidingWindowRateLimiter({ windowMs: 10_000, max: 10 });

const getActiveUser = db.prepare("SELECT id, username FROM users WHERE id = ? AND status = 'active'");
const insertMessage = db.prepare('INSERT INTO messages (room, sender_id, content, product_id) VALUES (?, ?, ?, ?)');
const getMessageById = db.prepare(`
  SELECT messages.id, messages.content, messages.created_at,
         users.id AS sender_id, users.display_name AS sender_name,
         products.id AS product_id, products.name AS product_name
  FROM messages
  JOIN users ON users.id = messages.sender_id
  LEFT JOIN products ON products.id = messages.product_id
  WHERE messages.id = ?
`);

// Adapts an Express middleware (session parser) to run inside the Socket.IO middleware chain.
function wrapExpressMiddleware(middleware) {
  return (socket, next) => middleware(socket.request, {}, next);
}

// Only meaningful for a 1:1 room — global chat has no single "the product this
// message is about", so productId is always ignored there.
function resolveProductForRoom(room, productId) {
  if (productId == null) return null;
  const pair = parseDmRoom(room);
  if (!pair) return null;
  const product = resolveChatProduct(productId, pair[0], pair[1]);
  return product ? product.id : null;
}

function initChatSocket(io, sessionMiddleware) {
  io.use(wrapExpressMiddleware(sessionMiddleware));

  io.use((socket, next) => {
    const userId = socket.request.session && socket.request.session.userId;
    if (!userId) return next(new Error('unauthorized'));
    const user = getActiveUser.get(userId);
    if (!user) return next(new Error('unauthorized'));
    socket.user = user;
    next();
  });

  io.on('connection', (socket) => {
    // Every authenticated socket gets its own notification channel, separate
    // from any chat room it may or may not join.
    socket.join(notificationRoom(socket.user.id));

    socket.on('chat:join', (payload) => {
      const room = payload && payload.room;
      if (typeof room !== 'string' || !isUserAllowedInRoom(socket.user.id, room)) return;
      socket.join(room);
    });

    socket.on('chat:message', (payload) => {
      const room = payload && payload.room;
      const content = payload && payload.content;

      if (typeof room !== 'string' || !isUserAllowedInRoom(socket.user.id, room)) return;
      if (!isValidMessage(content)) return;

      if (messageRateLimiter.hit(socket.user.id)) {
        socket.emit('chat:error', { message: '메시지를 너무 빠르게 보내고 있습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }

      // Re-check status at send time in case the account was suspended mid-session.
      const stillActive = getActiveUser.get(socket.user.id);
      if (!stillActive) return;

      const productId = resolveProductForRoom(room, payload && payload.productId);

      const info = insertMessage.run(room, socket.user.id, content.trim(), productId);
      const saved = getMessageById.get(info.lastInsertRowid);
      io.to(room).emit('chat:message', saved);

      // Every connected socket sits in its own notificationRoom regardless of which
      // chat room (if any) it has joined, so this reaches the recipient even while
      // they're elsewhere on the site — lets the header chat icon react live.
      const dmPair = parseDmRoom(room);
      if (dmPair) {
        const recipientId = dmPair.find((uid) => uid !== socket.user.id);
        if (recipientId) io.to(notificationRoom(recipientId)).emit('chat:new', { room });
      }
    });
  });
}

module.exports = initChatSocket;
