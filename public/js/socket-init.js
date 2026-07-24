// Single shared Socket.IO connection for the whole page — chat.js and
// notifications.js both reuse window.__appSocket instead of each opening
// their own connection.
window.__appSocket = window.__appSocket || io();
