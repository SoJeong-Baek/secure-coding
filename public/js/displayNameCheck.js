(function () {
  function wire(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;

    const msg = document.createElement('p');
    msg.className = 'field-check-msg';
    input.insertAdjacentElement('afterend', msg);

    let debounceTimer = null;
    // Bumped on every new check and compared when a response comes back, so
    // a slow earlier request can't overwrite the result of a newer one
    // (e.g. typing quickly and the responses arrive out of order).
    let requestToken = 0;

    function check() {
      const name = input.value.trim();
      if (!name) {
        msg.textContent = '';
        msg.className = 'field-check-msg';
        return;
      }
      const token = ++requestToken;
      fetch('/api/display-name-availability?name=' + encodeURIComponent(name))
        .then((res) => res.json())
        .then((data) => {
          if (token !== requestToken) return;
          if (data.available) {
            msg.textContent = '✓ 사용 가능한 이름입니다';
            msg.className = 'field-check-msg is-ok';
          } else {
            msg.textContent = '✗ 이미 사용 중인 이름입니다';
            msg.className = 'field-check-msg is-taken';
          }
        })
        .catch(() => {
          // Network hiccup — stay silent rather than show a misleading state;
          // the server re-validates on submit regardless.
        });
    }

    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(check, 400);
    });
  }

  wire('displayName');
})();
