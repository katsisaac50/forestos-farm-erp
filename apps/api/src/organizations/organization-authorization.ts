import { ForbiddenException } from '@nestjs/common';
import {
  hasOrganizationRole,
  OrganizationContext,
  requireOrganizationContext,
} from './organization-context';

export const FINANCE_ORGANIZATION_ROLES = [
  'owner',
  'admin',
  'finance',
] as const;

/**
 * Enforces finance access using the resolved active organization membership.
 * Global account roles must not be used as a substitute for tenant membership.
 */
export function requireFinanceOrganizationAccess(
  context: OrganizationContext,
): OrganizationContext {
  const validContext = requireOrganizationContext(context);

  if (!hasOrganizationRole(validContext, [...FINANCE_ORGANIZATION_ROLES])) {
    throw new ForbiddenException(
      'Your organization membership does not permit access to finance operations',
    );
  }

  return validContext;
}