// Builds the assistant's user context: authenticated identity + profile + purchased policies.
// e.g. { role: "Client", name: "Asha", policies: [{ policy: "Senior Citizen Care", planType: "SENIOR_CITIZEN", status: "ACTIVE" }] }
import { config, serviceClient, logger } from '@ims/common';

export async function buildUserContext(user) {
  if (user.role !== 'CUSTOMER') return { role: 'Admin', name: user.name, policies: [] };
  const [profile, purchases] = await Promise.all([
    serviceClient(config.services.user, { timeoutMs: 3000 }).get(`/internal/users/${user.id}`).catch((err) => {
      logger.warn({ err: err.message }, 'Assistant context: profile unavailable');
      return null;
    }),
    serviceClient(config.services.policy, { timeoutMs: 3000 }).get(`/internal/users/${user.id}/purchases`).catch((err) => {
      logger.warn({ err: err.message }, 'Assistant context: purchases unavailable, answering without personalisation');
      return [];
    }),
  ]);
  return {
    role: 'Client',
    name: profile?.name || user.name,
    policies: (purchases || [])
      .filter((p) => ['ACTIVE', 'PENDING_PAYMENT', 'EXPIRED'].includes(p.status))
      .map((p) => ({ policy: p.policyName, planType: p.category, status: p.status, policyNumber: p.policyNumber || undefined })),
  };
}
