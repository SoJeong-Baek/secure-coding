const express = require('express');
const db = require('../db/database');
const { requireLogin } = require('../middleware/auth');
const { dmRoomName } = require('../utils/chatRoom');
const { resolveChatProduct } = require('../utils/chatProduct');
const { markRoomRead, unreadCountsByRoom, hasUnreadDm } = require('../utils/chatReads');

const router = express.Router();

const getUserById = db.prepare('SELECT id, public_id, username, display_name FROM users WHERE id = ?');
const getUserByPublicId = db.prepare('SELECT id, public_id, username, display_name FROM users WHERE public_id = ?');
const recentGlobalMessages = db.prepare(`
  SELECT messages.id, messages.content, messages.created_at, users.id AS sender_id, users.display_name AS sender_name
  FROM messages JOIN users ON users.id = messages.sender_id
  WHERE room = 'global'
  ORDER BY messages.id DESC LIMIT 50
`);
const recentDmMessages = db.prepare(`
  SELECT messages.id, messages.content, messages.created_at,
         users.id AS sender_id, users.display_name AS sender_name,
         products.id AS product_id, products.name AS product_name
  FROM messages
  JOIN users ON users.id = messages.sender_id
  LEFT JOIN products ON products.id = messages.product_id
  WHERE room = ?
  ORDER BY messages.id DESC LIMIT 50
`);
// Rooms are named "dm:<smallerId>-<largerId>", so every DM room this user has
// touched either starts with "dm:<id>-" or ends with "-<id>".
// CAST(? AS INTEGER) matters here: better-sqlite3 binds plain JS numbers as
// SQLite REAL, so without the cast "dm:%-' || ?" concatenates to 'dm:%-14.0'
// (not '...14') and silently never matches any real room name.
const myDmRooms = db.prepare(`
  SELECT DISTINCT room FROM messages
  WHERE room LIKE 'dm:' || CAST(? AS INTEGER) || '-%' OR room LIKE 'dm:%-' || CAST(? AS INTEGER)
`);

function listDmPartners(userId) {
  const rooms = myDmRooms.all(userId, userId);
  const unreadByRoom = unreadCountsByRoom(userId);
  const partners = rooms
    .map((r) => {
      const match = /^dm:(\d+)-(\d+)$/.exec(r.room);
      if (!match) return null;
      const [a, b] = [Number(match[1]), Number(match[2])];
      const partnerId = a === Number(userId) ? b : a;
      return { partnerId, unreadCount: unreadByRoom.get(r.room) || 0 };
    })
    .filter(Boolean);
  return partners
    .map(({ partnerId, unreadCount }) => {
      const user = getUserById.get(partnerId);
      return user ? { ...user, unread_count: unreadCount } : null;
    })
    .filter(Boolean);
}

router.get('/chat', requireLogin, (req, res) => {
  const messages = recentGlobalMessages.all().reverse();
  const partners = listDmPartners(req.user.id);
  res.render('chat/global', { title: '전체 채팅', messages, partners });
});

router.get('/chat/dm/:publicId', requireLogin, (req, res) => {
  const partner = getUserByPublicId.get(req.params.publicId);
  if (!partner) {
    return res.status(404).render('error', { title: '사용자 없음', message: '존재하지 않는 사용자입니다.' });
  }
  const targetId = partner.id;
  if (targetId === req.user.id) {
    return res.status(400).render('error', { title: '채팅 불가', message: '자기 자신과는 채팅할 수 없습니다.' });
  }
  const room = dmRoomName(req.user.id, targetId);
  markRoomRead(req.user.id, room);
  // app.js's global middleware already computed res.locals.hasUnreadDm for
  // this request *before* the route above ran markRoomRead, so without this
  // the header icon on the very page you just opened would still show the
  // stale "unread" alert until your next navigation. Recompute it now that
  // this room is marked read.
  res.locals.hasUnreadDm = hasUnreadDm(req.user.id);
  const messages = recentDmMessages.all(room).reverse();
  const partners = listDmPartners(req.user.id);
  const activeProduct = req.query.product ? resolveChatProduct(req.query.product, req.user.id, targetId) : null;
  res.render('chat/dm', { title: `${partner.display_name}님과의 채팅`, messages, partner, room, partners, activeProduct });
});

module.exports = router;
