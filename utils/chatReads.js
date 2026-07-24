const db = require('../db/database');

const getLatestMessageId = db.prepare('SELECT MAX(id) AS maxId FROM messages WHERE room = ?');
const upsertChatRead = db.prepare(`
  INSERT INTO chat_reads (user_id, room, last_read_message_id)
  VALUES (?, ?, ?)
  ON CONFLICT(user_id, room) DO UPDATE SET last_read_message_id = excluded.last_read_message_id
`);
// Same CAST(? AS INTEGER) requirement as routes/chat.js's myDmRooms — plain
// JS numbers bind as SQLite REAL, which would silently never match a room
// name like "dm:14-27" without the cast.
const hasUnreadDmStmt = db.prepare(`
  SELECT EXISTS(
    SELECT 1 FROM messages
    WHERE (room LIKE 'dm:' || CAST(? AS INTEGER) || '-%' OR room LIKE 'dm:%-' || CAST(? AS INTEGER))
      AND sender_id != ?
      AND id > COALESCE(
        (SELECT last_read_message_id FROM chat_reads WHERE chat_reads.user_id = ? AND chat_reads.room = messages.room),
        0
      )
  ) AS has_unread
`);

// Marks every message currently in `room` as read for `userId` — called when
// they open that DM thread (GET /chat/dm/:publicId).
function markRoomRead(userId, room) {
  const maxId = getLatestMessageId.get(room).maxId || 0;
  upsertChatRead.run(userId, room, maxId);
}

function hasUnreadDm(userId) {
  return !!hasUnreadDmStmt.get(userId, userId, userId, userId).has_unread;
}

// Same shape of query as hasUnreadDmStmt above, but grouped per room instead
// of collapsed to a single boolean — powers the per-partner unread badge in
// the chat sidebar (views/chat/global.ejs, views/chat/dm.ejs).
const unreadCountsByRoomStmt = db.prepare(`
  SELECT room, COUNT(*) AS unread
  FROM messages
  WHERE (room LIKE 'dm:' || CAST(? AS INTEGER) || '-%' OR room LIKE 'dm:%-' || CAST(? AS INTEGER))
    AND sender_id != ?
    AND id > COALESCE(
      (SELECT last_read_message_id FROM chat_reads WHERE chat_reads.user_id = ? AND chat_reads.room = messages.room),
      0
    )
  GROUP BY room
`);

function unreadCountsByRoom(userId) {
  const rows = unreadCountsByRoomStmt.all(userId, userId, userId, userId);
  return new Map(rows.map((r) => [r.room, r.unread]));
}

module.exports = { markRoomRead, hasUnreadDm, unreadCountsByRoom };
