import { createServiceApp } from '@ims/common';
import { handlers } from './handlers.js';

export const SERVICE = { name: 'claims-service', specName: 'claims', port: 4005, db: 'ims_claims' };
export const buildApp = () => createServiceApp({ name: SERVICE.name, specName: SERVICE.specName, handlers });
export { handlers };
