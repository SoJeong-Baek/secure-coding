(function () {
  const main = document.getElementById('product-photo-main');
  const thumbs = Array.from(document.querySelectorAll('.product-gallery__thumb'));
  const prevBtn = document.querySelector('[data-gallery-prev]');
  const nextBtn = document.querySelector('[data-gallery-next]');
  if (!main || thumbs.length === 0) return;

  let current = 0;

  function show(index) {
    current = (index + thumbs.length) % thumbs.length;
    main.src = thumbs[current].dataset.full;
    thumbs.forEach((t, i) => t.classList.toggle('is-active', i === current));
  }

  thumbs.forEach((thumb, i) => {
    thumb.addEventListener('click', () => show(i));
  });

  if (prevBtn) prevBtn.addEventListener('click', () => show(current - 1));
  if (nextBtn) nextBtn.addEventListener('click', () => show(current + 1));
})();
