const db = require('../db/database');

const insertNotification = db.prepare(
  'INSERT INTO notifications (user_id, type, message, link) VALUES (?, ?, ?, ?)'
);
const listByUser = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50');
const countUnreadStmt = db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0");
const markAllReadStmt = db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0');

// This only writes the persisted record — pushing it over Socket.IO in
// real time (when the recipient happens to be online) is a separate step
// the caller does via req.app.get('io'), so this module has no socket
// dependency and stays easy to unit test.
function createNotification(userId, type, message, link) {
  const info = insertNotification.run(userId, type, message, link || null);
  return {
    id: info.lastInsertRowid,
    user_id: userId,
    type,
    message,
    link: link || null,
    is_read: 0
  };
}

function listNotifications(userId) {
  return listByUser.all(userId);
}

function unreadCount(userId) {
  return countUnreadStmt.get(userId).c;
}

function markAllAsRead(userId) {
  markAllReadStmt.run(userId);
}

module.exports = { createNotification, listNotifications, unreadCount, markAllAsRead };
