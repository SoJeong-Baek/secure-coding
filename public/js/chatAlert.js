// The icon's src on page load is already correct — the server computes it
// from chat_reads (db/schema.sql, utils/chatReads.js), the same durable
// pattern the notification bell uses. This script only adds a live upgrade
// on top: if a DM arrives while this tab is open elsewhere on the site, swap
// the icon immediately instead of waiting for the next page load.
(function () {
  const icon = document.getElementById('chat-nav-icon');
  const socket = window.__appSocket;
  if (!icon || !socket) return;

  const onChatPage = location.pathname === '/chat' || location.pathname.startsWith('/chat/');
  if (onChatPage) return;

  socket.on('chat:new', () => {
    icon.src = '/icons/chat-alert.png';
  });
})();
