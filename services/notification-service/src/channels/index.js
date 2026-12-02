// Channel adapters. Replace the console adapters with SES/SendGrid (email) and
// an SMS gateway in production — same `send()` contract.
import { logger } from '@ims/common';

const maskEmail = (e = '') => e.replace(/^(.).*(@.*)$/, '$1***$2');
const maskPhone = (p = '') => p.replace(/.(?=.{4})/g, '*');

export const channels = {
  IN_APP: { async send() { return { status: 'DELIVERED' }; } }, // stored in inbox = delivered
  EMAIL: {
    async send({ user, title }) {
      if (!user?.email) return { status: 'SKIPPED', reason: 'no email' };
      logger.info({ to: maskEmail(user.email), subject: title }, 'EMAIL dispatched (console adapter)');
      return { status: 'SENT' };
    },
  },
  SMS: {
    async send({ user, message }) {
      if (!user?.phone) return { status: 'SKIPPED', reason: 'no phone' };
      logger.info({ to: maskPhone(user.phone), chars: message.length }, 'SMS dispatched (console adapter)');
      return { status: 'SENT' };
    },
  },
};
