import jwt from 'jsonwebtoken';
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

export const ROLES = Object.freeze({ CUSTOMER: 'CUSTOMER', ADMIN: 'ADMIN' });

export function signAccessToken(user) {
  return jwt.sign(
    { sub: String(user._id || user.id), role: user.role, email: user.email, name: user.name },
    config.jwtSecret,
    { expiresIn: config.accessTokenTtl, issuer: config.jwtIssuer, audience: config.jwtAudience, algorithm: 'HS256' },
  );
}

export function verifyAccessToken(token) {
  const p = jwt.verify(token, config.jwtSecret, {
    algorithms: ['HS256'], issuer: config.jwtIssuer, audience: config.jwtAudience,
  });
  return { id: p.sub, role: p.role, email: p.email, name: p.name };
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
}
