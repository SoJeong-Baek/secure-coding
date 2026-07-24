(function () {
  const btn = document.getElementById('favorite-toggle');
  if (!btn) return;

  const countEl = document.getElementById('favorite-count');

  btn.addEventListener('click', async () => {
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
      btn.textContent = data.favorited ? '💛 찜 해제' : '🤍 찜하기';
      if (countEl) countEl.textContent = data.count;
    } catch (err) {
      alert(err.message || '찜 처리 중 오류가 발생했습니다.');
    } finally {
      btn.disabled = false;
    }
  });
})();
