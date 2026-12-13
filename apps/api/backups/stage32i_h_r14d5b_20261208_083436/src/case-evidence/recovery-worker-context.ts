import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';

/**
 * Internal principal used only by the recovery escalation worker.
 *
 * Never construct this context from request headers, request bodies,
 * query parameters, or user-controlled identity fields.
 */
export const RECOVERY_WORKER_ID = 'system:recovery-escalation-worker';

export const RECOVERY_WORKER_AUDIT_EMAIL =
  'recovery-escalation-worker@forestos.internal';

/**
 * Creates a fresh, tenant-bound context for one active organization.
 *
 * The system role is intentionally separate from human application roles.
 * This helper does not grant owner, admin, finance, or manager privileges.
 */
export function createRecoveryWorkerContext(
  organizationId: string,
): OrganizationContext {
  const trustedOrganizationId =
    typeof organizationId === 'string' ? organizationId.trim() : '';

  if (!trustedOrganizationId) {
    throw new Error('A trusted organization ID is required for recovery work.');
  }

  return requireOrganizationContext({
    organizationId: trustedOrganizationId,
    userId: RECOVERY_WORKER_ID,
    roles: ['system'],
  });
}

/**
 * Audit attribution for internal recovery-worker actions.
 * actorType is metadata, not an authorization role.
 */
export function recoveryWorkerAuditContext(organizationId: string) {
  const context = createRecoveryWorkerContext(organizationId);

  return {
    tenantId: context.organizationId,
    actorEmail: RECOVERY_WORKER_AUDIT_EMAIL,
    metadata: {
      actorType: 'system',
      worker: RECOVERY_WORKER_ID,
    },
  };
}