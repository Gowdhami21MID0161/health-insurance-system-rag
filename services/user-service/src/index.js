import { startService, config, logger } from '@ims/common';
import { buildApp, SERVICE } from './app.js';
import { seedAdmin } from './handlers.js';

startService({
  name: SERVICE.name,
  app: buildApp(),
  port: Number(process.env.PORT || SERVICE.port),
  mongoUri: config.mongoUri(SERVICE.db),
  onReady: () => seedAdmin(logger),
}).catch((err) => { logger.fatal({ err }, 'Failed to start'); process.exit(1); });
