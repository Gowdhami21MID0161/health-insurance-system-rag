// Runtime context propagation (part of the Context Engineering Layer):
// every request carries a correlation id + caller identity through async calls,
// logs and downstream service calls.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const als = new AsyncLocalStorage();
const VALID_ID = /^[A-Za-z0-9-]{8,64}$/;

export const requestContext = () => als.getStore() || {};

export function contextMiddleware(req, res, next) {
  const incoming = req.get('x-correlation-id');
  const correlationId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
  res.set('x-correlation-id', correlationId);
  als.run({ correlationId }, next);
}

export function setContextUser(user) {
  const store = als.getStore();
  if (store && user) {
    store.userId = user.id;
    store.role = user.role;
  }
}
