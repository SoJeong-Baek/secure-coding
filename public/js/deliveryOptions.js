(function () {
  const yesRadio = document.querySelector('input[name="parcelDelivery"][data-parcel-yes]');
  const noRadio = document.querySelector('input[name="parcelDelivery"][data-parcel-no]');
  const feeSection = document.querySelector('[data-shipping-fee-section]');
  if (!yesRadio || !noRadio || !feeSection) return;

  function sync() {
    feeSection.hidden = !yesRadio.checked;
  }

  yesRadio.addEventListener('change', sync);
  noRadio.addEventListener('change', sync);
  sync();
})();
