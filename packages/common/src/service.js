import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { contextMiddleware } from './context.js';
import { logger, requestLogger } from './logger.js';
import { sanitizeMiddleware } from './sanitize.js';
import { errorHandler, NotFound } from './errors.js';
import { loadSpec, mountFromSpec } from './spec.js';
import { connectMongo } from './db.js';

/**
 * Build an Express app for a microservice whose HTTP surface is defined by
 * specs/openapi/<specName>.openapi.yaml. No network/DB side effects, so the
 * harness can construct it in-process.
 */
export function createServiceApp({ name, specName, handlers }) {
  const spec = loadSpec(specName);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(contextMiddleware);
  app.use(express.json({ limit: '100kb' }));
  app.use(sanitizeMiddleware);
  app.use(requestLogger);

  app.get('/health', (req, res) => res.json({ status: 'UP', service: name, specVersion: spec.info.version }));
  app.get('/ready', (req, res) => {
    const ok = mongoose.connection.readyState === 1;
    res.status(ok ? 200 : 503).json({ status: ok ? 'READY' : 'NOT_READY', service: name });
  });

  mountFromSpec(app, spec, handlers);

  app.use((req, res, next) => next(NotFound(`No operation ${req.method} ${req.path} in ${specName} spec`)));
  app.use(errorHandler);
  return app;
}

export async function startService({ name, app, port, mongoUri, onReady }) {
  process.env.SERVICE_NAME = name;
  await connectMongo(mongoUri);
  if (onReady) await onReady();
  const server = app.listen(port, () => logger.info({ port }, `${name} listening`));
  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down');
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}
