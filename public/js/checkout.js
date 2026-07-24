(function () {
  const btn = document.getElementById('pay-button');
  if (!btn || typeof TossPayments === 'undefined') return;

  btn.addEventListener('click', async () => {
    btn.disabled = true;

    const clientKey = btn.dataset.clientKey;
    const customerKey = btn.dataset.customerKey;
    const orderId = btn.dataset.orderId;
    const amount = Number(btn.dataset.amount);
    const orderName = btn.dataset.orderName;

    try {
      const tossPayments = TossPayments(clientKey);
      const payment = tossPayments.payment({ customerKey });

      await payment.requestPayment({
        method: 'CARD',
        amount: { currency: 'KRW', value: amount },
        orderId,
        orderName,
        successUrl: window.location.origin + '/payments/success',
        failUrl: window.location.origin + '/payments/fail'
      });
    } catch (err) {
      // The SDK rejects this promise when the user cancels the payment
      // window or it can't even open; a real charge failure is handled by
      // Toss redirecting the browser to failUrl instead.
      console.error('결제 요청이 취소되었거나 실패했습니다:', err);
      btn.disabled = false;
    }
  });
})();
