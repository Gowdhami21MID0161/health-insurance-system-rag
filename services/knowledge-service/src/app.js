import { createServiceApp } from '@ims/common';
import { handlers } from './handlers.js';

export const SERVICE = { name: 'knowledge-service', specName: 'knowledge', port: 4007, db: 'ims_knowledge' };
export const buildApp = () => createServiceApp({ name: SERVICE.name, specName: SERVICE.specName, handlers });
export { handlers };
