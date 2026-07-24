const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const { Server } = require('socket.io');

const config = require('./config');
require('./db/database'); // ensures schema is created before anything else touches the db
const SqliteSessionStore = require('./db/sessionStore');
const { loadCurrentUser } = require('./middleware/auth');
const csrfProtection = require('./middleware/csrf');
const initChatSocket = require('./sockets/chat');
const { unreadCount } = require('./utils/notifications');
const { hasUnreadDm } = require('./utils/chatReads');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const productRoutes = require('./routes/products');
const chatRoutes = require('./routes/chat');
const adminRoutes = require('./routes/admin');
const paymentRoutes = require('./routes/payments');
const favoriteRoutes = require('./routes/favorites');
const notificationRoutes = require('./routes/notifications');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.set('io', io); // lets route handlers push real-time events (e.g. sale notifications)

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://js.tosspayments.com', 'https://t1.daumcdn.net'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.tosspayments.com'],
        connectSrc: ["'self'", 'ws:', 'wss:', 'https://*.tosspayments.com'],
        frameSrc: [
          "'self'",
          'https://*.tosspayments.com',
          'https://postcode.map.daum.net',
          'https://postcode.map.kakao.com'
        ]
      }
    }
  })
);

app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));

const sessionMiddleware = session({
  store: new SqliteSessionStore(),
  name: 'connect.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: 24 * 60 * 60 * 1000
  }
});
app.use(sessionMiddleware);

app.use(loadCurrentUser);

// Anything error pages (CSRF rejection, 404, 500) might render must be set
// before csrfProtection, since a rejected request never reaches middleware
// registered after it.
app.use((req, res, next) => {
  res.locals.unreadNotifications = req.user ? unreadCount(req.user.id) : 0;
  // Server-computed baseline for the header chat icon — reliable even if the
  // live Socket.IO push (public/js/chatAlert.js) was missed on some other
  // page load (tab was closed, briefly disconnected, etc). See db/schema.sql
  // chat_reads and 3.10 in README for why this exists.
  res.locals.hasUnreadDm = req.user ? hasUnreadDm(req.user.id) : false;
  next();
});

app.use(csrfProtection);

// Simple one-shot flash message (set req.session.flash, read once here).
app.use((req, res, next) => {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
});

app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads'), { maxAge: '1h' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/', authRoutes);
app.use('/', userRoutes);
app.use('/', productRoutes);
app.use('/', chatRoutes);
app.use('/', adminRoutes);
app.use('/', paymentRoutes);
app.use('/', favoriteRoutes);
app.use('/', notificationRoutes);

app.use((req, res) => {
  res.status(404).render('error', { title: '페이지를 찾을 수 없습니다', message: '요청하신 페이지가 존재하지 않습니다.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: '오류가 발생했습니다', message: '서버 내부 오류가 발생했습니다.' });
});

initChatSocket(io, sessionMiddleware);

module.exports = { app, server, io };
