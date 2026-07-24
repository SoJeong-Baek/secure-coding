(function () {
  const list = document.getElementById('messages');
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  if (!list || !form || !input) return;

  const room = list.dataset.room;
  const self = Number(list.dataset.self);
  const productId = list.dataset.productId ? Number(list.dataset.productId) : null;
  const socket = window.__appSocket;
  if (!socket) return;

  function joinRoom() {
    socket.emit('chat:join', { room });
  }
  // The shared socket (from socket-init.js) may already be connected by the
  // time this runs, in which case 'connect' has already fired and waiting
  // for it again would hang forever.
  if (socket.connected) {
    joinRoom();
  } else {
    socket.on('connect', joinRoom);
  }

  function appendMessage(m) {
    const mine = m.sender_id === self;

    const li = document.createElement('li');
    li.dataset.id = m.id;
    li.className = 'chat-msg ' + (mine ? 'chat-msg--mine' : 'chat-msg--theirs');

    if (!mine) {
      const sender = document.createElement('span');
      sender.className = 'chat-msg__sender';
      sender.textContent = m.sender_name;
      li.appendChild(sender);
    }

    const bubble = document.createElement('div');
    bubble.className = 'chat-msg__bubble';
    // textContent (not innerHTML) so message content can never be interpreted as markup.
    bubble.appendChild(document.createTextNode(m.content));

    if (m.product_name) {
      bubble.appendChild(document.createTextNode(' '));
      const tag = document.createElement('a');
      tag.className = 'chat-message-tag';
      tag.href = '/products/' + m.product_id;
      tag.textContent = '[' + m.product_name + ']';
      bubble.appendChild(tag);
    }

    li.appendChild(bubble);

    const time = document.createElement('time');
    time.className = 'chat-msg__time';
    time.textContent = m.created_at;
    li.appendChild(time);

    list.appendChild(li);
    list.scrollTop = list.scrollHeight;
  }

  function appendSystemNotice(text) {
    const li = document.createElement('li');
    li.className = 'chat-msg chat-msg--system';
    li.textContent = text;
    list.appendChild(li);
    list.scrollTop = list.scrollHeight;
  }

  socket.on('chat:message', appendMessage);
  socket.on('chat:error', (err) => appendSystemNotice((err && err.message) || '메시지를 보낼 수 없습니다.'));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const content = input.value.trim();
    if (!content) return;
    socket.emit('chat:message', { room, content, productId });
    input.value = '';
  });

  list.scrollTop = list.scrollHeight;
})();
