import { createServiceApp } from '@ims/common';
import { handlers } from './handlers.js';

export const SERVICE = { name: 'payment-service', specName: 'payment', port: 4004, db: 'ims_payments' };
export const buildApp = () => createServiceApp({ name: SERVICE.name, specName: SERVICE.specName, handlers });
export { handlers };
