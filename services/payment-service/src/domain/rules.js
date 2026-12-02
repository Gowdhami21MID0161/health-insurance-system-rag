// Payment domain rules (pure). BR-08 payment integrity, BR-15 card minimisation.

export function luhnValid(number) {
  let sum = 0;
  let dbl = false;
  for (let i = number.length - 1; i >= 0; i -= 1) {
    let d = Number(number[i]);
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function cardBrand(number) {
  if (/^4/.test(number)) return 'VISA';
  if (/^(5[1-5]|2[2-7])/.test(number)) return 'MASTERCARD';
  if (/^3[47]/.test(number)) return 'AMEX';
  if (/^(60|65|81|82)/.test(number)) return 'RUPAY';
  return 'CARD';
}

/** BR-15: the ONLY card data that may be persisted. */
export function maskCard(card) {
  return { cardBrand: cardBrand(card.number), cardLast4: card.number.slice(-4) };
}

export function cardExpired(card, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  return card.expYear < y || (card.expYear === y && card.expMonth < m);
}

/** Validate the method-specific payload. Returns error message or null. */
export function paymentMethodError(body, now = new Date()) {
  if (body.method === 'CARD') {
    if (!body.card) return 'Card details are required for CARD payments';
    if (!luhnValid(body.card.number)) return 'Invalid card number';
    if (cardExpired(body.card, now)) return 'Card has expired';
  }
  if (body.method === 'UPI' && !body.upiId) return 'upiId is required for UPI payments';
  if (body.method === 'NETBANKING' && !body.bankCode) return 'bankCode is required for NETBANKING payments';
  return null;
}

/** BR-08: may this user pay for this purchase? Returns violation or null. */
export function paymentViolation(purchase, userId) {
  if (!purchase || String(purchase.userId) !== String(userId)) return { status: 404, message: 'Purchase not found' };
  if (purchase.status !== 'PENDING_PAYMENT') return { rule: 'BR-08', message: `Purchase is ${purchase.status} and cannot be paid` };
  if (!(purchase.totalPremium > 0)) return { rule: 'BR-08', message: 'Purchase has no payable amount' };
  return null;
}
