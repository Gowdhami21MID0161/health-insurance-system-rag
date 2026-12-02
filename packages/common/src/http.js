// Service-to-service HTTP client. Propagates correlation id, authenticates with
// the shared internal key, applies a timeout, and maps upstream errors.
import { config } from './config.js';
import { requestContext } from './context.js';
import { AppError } from './errors.js';

export function serviceClient(baseUrl, { timeoutMs = 5000 } = {}) {
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(baseUrl + path, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-internal-key': config.internalKey,
          'x-correlation-id': requestContext().correlationId || '',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new AppError(503, 'UPSTREAM_UNAVAILABLE', `Dependent service unavailable (${new URL(baseUrl).host})`);
    }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status < 500) throw new AppError(res.status, data?.error?.code || 'UPSTREAM_ERROR', data?.error?.message || 'Upstream request failed', data?.error?.details);
      throw new AppError(502, 'UPSTREAM_ERROR', 'Dependent service failed');
    }
    return data;
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b ?? {}),
  };
}
