(function () {
  const socket = window.__appSocket;
  if (!socket) return;

  function getContainer() {
    let el = document.getElementById('toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  }

  function showToast(notification) {
    const container = getContainer();

    const toast = document.createElement('div');
    toast.className = 'toast-notification';

    const link = document.createElement('a');
    link.href = notification.link || '/notifications';
    // textContent (not innerHTML) — this is user-adjacent data (a product
    // name flows into the message), never render it as markup.
    link.textContent = notification.message;
    toast.appendChild(link);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-notification__close';
    closeBtn.setAttribute('aria-label', '닫기');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());
    toast.appendChild(closeBtn);

    container.appendChild(toast);
    setTimeout(() => toast.remove(), 8000);
  }

  function markBellUnread() {
    const bell = document.getElementById('notifications-nav-icon');
    if (bell) bell.src = '/icons/bell-alert.png';
  }

  socket.on('notification', (notification) => {
    showToast(notification);
    markBellUnread();
  });
})();
