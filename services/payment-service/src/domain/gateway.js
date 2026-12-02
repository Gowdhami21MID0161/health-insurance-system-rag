// Payment-gateway adapter. Swap MockGateway for a real PSP (Razorpay/Stripe/...)
// implementing the same `charge()` contract. The adapter receives raw card data
// transiently; it is NEVER persisted (BR-15).
import { randomUUID } from 'node:crypto';

export const MockGateway = {
  name: 'mock',
  async charge({ amount, method, card, upiId }) {
    await new Promise((r) => setTimeout(r, 150)); // simulate network latency
    const ref = `MOCK-${randomUUID().slice(0, 13).toUpperCase()}`;
    // Deterministic test triggers (like real PSP sandboxes):
    if (method === 'CARD' && card.number.endsWith('0002')) return { ok: false, ref, reason: 'Card declined: insufficient funds' };
    if (method === 'UPI' && upiId.startsWith('fail')) return { ok: false, ref, reason: 'UPI request declined by payer' };
    if (amount > 10_000_000) return { ok: false, ref, reason: 'Amount exceeds gateway limit' };
    return { ok: true, ref };
  },
};

export const gateway = MockGateway;
