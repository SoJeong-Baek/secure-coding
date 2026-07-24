const express = require('express');
const { requireLogin } = require('../middleware/auth');
const { listNotifications, markAllAsRead } = require('../utils/notifications');

const router = express.Router();

router.get('/notifications', requireLogin, (req, res) => {
  const notifications = listNotifications(req.user.id);
  markAllAsRead(req.user.id);
  res.render('notifications', { title: '알림', notifications });
});

module.exports = router;
