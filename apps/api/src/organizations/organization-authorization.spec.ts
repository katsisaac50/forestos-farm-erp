import { ForbiddenException } from '@nestjs/common';
import {
  FINANCE_ORGANIZATION_ROLES,
  requireFinanceOrganizationAccess,
} from './organization-authorization';
import { OrganizationContext } from './organization-context';

describe('Finance organization authorization', () => {
  const baseContext = {
    organizationId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    userId: '111111111111111111111111',
    roles: [],
  } as OrganizationContext;

  it.each(['owner', 'admin', 'finance'])(
    'allows the %s organization role',
    (role) => {
      const context = { ...baseContext, roles: [role] };

      expect(requireFinanceOrganizationAccess(context)).toBe(context);
    },
  );

  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role',
    (role) => {
      const context = { ...baseContext, roles: [role] };

      expect(() => requireFinanceOrganizationAccess(context))
        .toThrow(ForbiddenException);
    },
  );

  it('denies an empty membership role list', () => {
    const context = { ...baseContext, roles: [] };

    expect(() => requireFinanceOrganizationAccess(context))
      .toThrow(ForbiddenException);
  });

  it('exposes exactly the approved finance roles', () => {
    expect([...FINANCE_ORGANIZATION_ROLES]).toEqual([
      'owner',
      'admin',
      'finance',
    ]);
  });
});