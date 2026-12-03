// Edge routing table: public path prefix -> owning microservice.
// /internal/* is never routed (service-to-service only, NFR-02).
export const ROUTES = [
  { service: 'user', prefixes: ['/api/v1/auth', '/api/v1/users', '/api/v1/kyc', '/api/v1/admin/customers', '/api/v1/admin/reports/customers'] },
  { service: 'policy', prefixes: ['/api/v1/policies', '/api/v1/purchases', '/api/v1/admin/policies', '/api/v1/admin/purchases', '/api/v1/admin/reports/policies'] },
  { service: 'premium', prefixes: ['/api/v1/premiums'] },
  { service: 'payment', prefixes: ['/api/v1/payments', '/api/v1/admin/payments', '/api/v1/admin/reports/payments'] },
  { service: 'claims', prefixes: ['/api/v1/claims', '/api/v1/admin/claims', '/api/v1/admin/reports/claims'] },
  { service: 'notification', prefixes: ['/api/v1/notifications', '/api/v1/admin/notifications'] },
  { service: 'knowledge', prefixes: ['/api/v1/assistant', '/api/v1/admin/documents', '/api/v1/admin/knowledge'] },
];

export function resolveService(path) {
  for (const r of ROUTES) {
    if (r.prefixes.some((p) => path === p || path.startsWith(`${p}/`))) return r.service;
  }
  return null;
}
