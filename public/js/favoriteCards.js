(function () {
  const buttons = document.querySelectorAll('button.product-card__favorite');
  if (buttons.length === 0) return;

  buttons.forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();

      const productId = btn.dataset.productId;
      const favorited = btn.dataset.favorited === 'true';
      const action = favorited ? 'unfavorite' : 'favorite';

      btn.disabled = true;
      try {
        const res = await fetch('/products/' + productId + '/' + action, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'X-CSRF-Token': btn.dataset.csrf
          }
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '요청에 실패했습니다.');

        btn.dataset.favorited = data.favorited ? 'true' : 'false';
        btn.textContent = data.favorited ? '💛' : '🤍';
      } catch (err) {
        alert(err.message || '찜 처리 중 오류가 발생했습니다.');
      } finally {
        btn.disabled = false;
      }
    });
  });
})();
