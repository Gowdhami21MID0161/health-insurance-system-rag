import { logger } from '@ims/common';
import { buildGateway } from './app.js';

process.env.SERVICE_NAME = 'api-gateway';
const port = Number(process.env.PORT || 8080);
buildGateway().listen(port, () => logger.info({ port }, 'API gateway listening'));
