import { createServiceApp } from '@ims/common';
import { handlers } from './handlers.js';

export const SERVICE = { name: 'policy-service', specName: 'policy', port: 4002, db: 'ims_policies' };
export const buildApp = () => createServiceApp({ name: SERVICE.name, specName: SERVICE.specName, handlers });
export { handlers };
