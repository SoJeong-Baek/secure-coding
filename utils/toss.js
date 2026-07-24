const config = require('../config');

const TOSS_API_BASE = 'https://api.tosspayments.com';

class TossConfirmError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'TossConfirmError';
    this.code = code;
    this.status = status;
  }
}

// Server-to-server payment confirmation. This — not the browser landing on
// successUrl — is the only thing that actually proves money changed hands;
// a forged/replayed redirect to successUrl proves nothing on its own.
// https://docs.tosspayments.com/reference (POST /v1/payments/confirm)
async function confirmPayment(paymentKey, orderId, amount) {
  if (!config.tossSecretKey) {
    throw new TossConfirmError('TOSS_SECRET_KEY가 설정되지 않았습니다.', 'NOT_CONFIGURED', 500);
  }

  const authHeader = 'Basic ' + Buffer.from(`${config.tossSecretKey}:`).toString('base64');
  const res = await fetch(`${TOSS_API_BASE}/v1/payments/confirm`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ paymentKey, orderId, amount })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new TossConfirmError(data.message || '결제 승인에 실패했습니다.', data.code, res.status);
  }
  return data;
}

module.exports = { confirmPayment, TossConfirmError };
