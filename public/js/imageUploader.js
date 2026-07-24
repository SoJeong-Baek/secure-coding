(function () {
  const root = document.querySelector('[data-image-uploader]');
  if (!root) return;

  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const max = parseInt(root.dataset.max, 10) || 5;

  const grid = root.querySelector('[data-grid]');
  const addTile = root.querySelector('[data-add-tile]');
  const fileInput = root.querySelector('[data-file-input]');
  const orderInput = root.querySelector('[data-order-input]');
  const countEl = root.querySelector('[data-count]');
  const existingDataEl = document.querySelector('[data-existing-images]');

  // items are kept in display order; items[0] is always the cover photo.
  // 'existing' items are photos already saved on the server (id + url);
  // 'new' items are File objects picked in this session, not uploaded yet.
  let items = [];
  try {
    const existing = existingDataEl ? JSON.parse(existingDataEl.textContent || '[]') : [];
    items = existing.map((img) => ({ type: 'existing', id: img.id, url: img.url }));
  } catch (err) {
    items = [];
  }

  function buildItemEl(item, isCover) {
    const el = document.createElement('div');
    el.className = 'image-uploader__item';

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = '상품 사진';
    el.appendChild(img);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'image-uploader__remove';
    removeBtn.setAttribute('aria-label', '사진 삭제');
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeItem(item);
    });
    el.appendChild(removeBtn);

    if (isCover) {
      const badge = document.createElement('span');
      badge.className = 'image-uploader__badge';
      badge.textContent = '대표 사진';
      el.appendChild(badge);
    } else {
      el.classList.add('image-uploader__item--pickable');
      el.title = '클릭하면 대표 사진으로 설정됩니다';
      el.addEventListener('click', () => setCover(item));
    }

    return el;
  }

  function render() {
    grid.querySelectorAll('.image-uploader__item').forEach((el) => el.remove());
    items.forEach((item, idx) => {
      grid.appendChild(buildItemEl(item, idx === 0));
    });
    addTile.style.display = items.length >= max ? 'none' : '';
    countEl.textContent = items.length;
  }

  function sync() {
    const dt = new DataTransfer();
    items.filter((i) => i.type === 'new').forEach((i) => dt.items.add(i.file));
    fileInput.files = dt.files;
    if (orderInput) {
      orderInput.value = items.map((i) => (i.type === 'existing' ? `e${i.id}` : 'n')).join(',');
    }
  }

  function setCover(item) {
    items = [item, ...items.filter((i) => i !== item)];
    render();
    sync();
  }

  function removeItem(item) {
    if (item.type === 'new') URL.revokeObjectURL(item.url);
    items = items.filter((i) => i !== item);
    render();
    sync();
  }

  fileInput.addEventListener('change', () => {
    const picked = Array.from(fileInput.files || []);
    for (const file of picked) {
      if (items.length >= max) break;
      if (!ALLOWED_TYPES.includes(file.type)) continue;
      items.push({ type: 'new', file, url: URL.createObjectURL(file) });
    }
    render();
    sync();
  });

  render();
  sync();
})();
