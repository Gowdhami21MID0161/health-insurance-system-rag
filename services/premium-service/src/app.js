import { createServiceApp } from '@ims/common';
import { handlers } from './handlers.js';

export const SERVICE = { name: 'premium-service', specName: 'premium', port: 4003, db: 'ims_premiums' };
export const buildApp = () => createServiceApp({ name: SERVICE.name, specName: SERVICE.specName, handlers });
export { handlers };
