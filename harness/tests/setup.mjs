// Deterministic env for in-process harness runs (no DB, no network).
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'harness-jwt-secret-0123456789abcdef0123456789';
process.env.INTERNAL_API_KEY = 'harness-internal-key-0123456789';
process.env.LOG_LEVEL = 'silent';
