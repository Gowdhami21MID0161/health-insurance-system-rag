// Central, env-driven configuration. Getters read process.env lazily so tests
// and the harness can set env vars before use. Production refuses weak secrets.
const DEV_JWT = 'dev-only-insecure-jwt-secret-change-me-0123456789';
const DEV_INTERNAL = 'dev-only-internal-key';

const isProd = () => process.env.NODE_ENV === 'production';

function required(name, devFallback, minLength = 1) {
  const value = process.env[name];
  if (value && value.length >= minLength) return value;
  if (isProd()) throw new Error(`Configuration error: ${name} must be set (min length ${minLength}) in production`);
  return devFallback;
}

export const config = {
  get env() { return process.env.NODE_ENV || 'development'; },
  get isProd() { return isProd(); },
  get logLevel() { return process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'); },
  get jwtSecret() { return required('JWT_SECRET', DEV_JWT, 32); },
  get jwtIssuer() { return 'ims-user-service'; },
  get jwtAudience() { return 'ims-api'; },
  get accessTokenTtl() { return process.env.JWT_ACCESS_TTL || '15m'; },
  get refreshTokenTtlDays() { return Number(process.env.JWT_REFRESH_TTL_DAYS || 7); },
  get internalKey() { return required('INTERNAL_API_KEY', DEV_INTERNAL, 16); },
  get services() {
    const e = process.env;
    return {
      user: e.USER_SERVICE_URL || 'http://localhost:4001',
      policy: e.POLICY_SERVICE_URL || 'http://localhost:4002',
      premium: e.PREMIUM_SERVICE_URL || 'http://localhost:4003',
      payment: e.PAYMENT_SERVICE_URL || 'http://localhost:4004',
      claims: e.CLAIMS_SERVICE_URL || 'http://localhost:4005',
      notification: e.NOTIFICATION_SERVICE_URL || 'http://localhost:4006',
      knowledge: e.KNOWLEDGE_SERVICE_URL || 'http://localhost:4007',
    };
  },
  /**
   * MONGO_URI      full URI for this one service (used by docker-compose)
   * MONGO_BASE_URL server URL shared by all services, e.g. a MongoDB Atlas
   *                "mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/?retryWrites=true";
   *                each service appends its own database name.
   */
  mongoUri(dbName) {
    if (process.env.MONGO_URI) return process.env.MONGO_URI;
    const url = new URL(process.env.MONGO_BASE_URL || 'mongodb://localhost:27017');
    url.pathname = `/${dbName}`;
    return url.toString();
  },
};
