import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { config, contextMiddleware, requestContext, requestLogger, logger } from '@ims/common';
import { ROUTES, resolveService } from './routes.js';

export function buildGateway() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));

  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  const origins = (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim());
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id'],
    maxAge: 600,
  }));
  app.use(contextMiddleware);
  app.use(requestLogger);

  app.get('/health', (req, res) => res.json({ status: 'UP', service: 'api-gateway' }));
  app.get('/health/services', async (req, res) => {
    const entries = await Promise.all(Object.entries(config.services).map(async ([name, url]) => {
      try {
        const r = await fetch(`${url}/ready`, { signal: AbortSignal.timeout(2000) });
        return [name, r.ok ? 'UP' : 'DEGRADED'];
      } catch { return [name, 'DOWN']; }
    }));
    const statuses = Object.fromEntries(entries);
    res.status(Object.values(statuses).every((s) => s === 'UP') ? 200 : 503).json(statuses);
  });

  // Rate limiting: global, plus a strict limiter on credential endpoints (brute-force defence).
  app.use('/api', rateLimit({ windowMs: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN || 300), standardHeaders: 'draft-7', legacyHeaders: false }));
  app.use(['/api/v1/auth/login', '/api/v1/auth/register', '/api/v1/auth/refresh'], rateLimit({
    windowMs: 15 * 60_000, limit: Number(process.env.AUTH_RATE_LIMIT || 20), standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many authentication attempts. Try again later.' } },
  }));

  const proxies = Object.fromEntries(ROUTES.map(({ service }) => [service, createProxyMiddleware({
    target: config.services[service],
    changeOrigin: true,
    proxyTimeout: ['knowledge', 'claims', 'user'].includes(service) ? 120_000 : 15_000, // LLM answers, document analysis and uploads take longer
    on: {
      proxyReq(proxyReq) {
        proxyReq.removeHeader('x-internal-key'); // clients can never impersonate a service
        proxyReq.setHeader('x-correlation-id', requestContext().correlationId || '');
      },
      error(err, req, res) {
        logger.error({ err: err.message, service }, 'Upstream unavailable');
        if (!res.headersSent) {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: `${service} service is unavailable`, hint: `${service}-service is not running or is still waiting for MongoDB; check its logs` } }));
        }
      },
    },
  })]));

  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next();
    const service = resolveService(req.path);
    if (!service) return next();
    return proxies[service](req, res, next);
  });

  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found', correlationId: requestContext().correlationId } }));
  return app;
}
