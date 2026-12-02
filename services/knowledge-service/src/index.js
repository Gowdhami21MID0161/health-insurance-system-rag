import { startService, config, logger } from '@ims/common';
import { buildApp, SERVICE } from './app.js';
import { getProviders } from './providers/index.js';
import { resumePendingIngestion } from './ingestion/queue.js';

startService({
  name: SERVICE.name,
  app: buildApp(),
  port: Number(process.env.PORT || SERVICE.port),
  mongoUri: config.mongoUri(SERVICE.db),
  onReady: async () => {
    const providers = getProviders();
    await providers.index.ensure(); // creates / updates the Azure AI Search index schema
    await resumePendingIngestion();
  },
}).catch((err) => { logger.fatal({ err }, 'Failed to start'); process.exit(1); });
