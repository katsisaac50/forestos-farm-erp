import {
  createRecoveryWorkerContext,
  RECOVERY_WORKER_AUDIT_EMAIL,
  RECOVERY_WORKER_ID,
  recoveryWorkerAuditContext,
} from './recovery-worker-context';

describe('Recovery worker context', () => {
  const organizationId = '507f1f77bcf86cd799439011';

  it('creates a context bound to the supplied organization', () => {
    const context = createRecoveryWorkerContext(organizationId);

    expect(context.organizationId).toBe(organizationId);
  });

  it('uses the dedicated system worker identity', () => {
    const context = createRecoveryWorkerContext(organizationId);

    expect(context.userId).toBe(RECOVERY_WORKER_ID);
    expect(context.roles).toEqual(['system']);
  });

  it('does not grant human privileged roles', () => {
    const context = createRecoveryWorkerContext(organizationId);

    expect(context.roles).not.toContain('owner');
    expect(context.roles).not.toContain('admin');
    expect(context.roles).not.toContain('finance');
    expect(context.roles).not.toContain('manager');
  });

  it('trims organization ID whitespace', () => {
    const context = createRecoveryWorkerContext(`  ${organizationId}  `);

    expect(context.organizationId).toBe(organizationId);
  });

  it('rejects an empty organization ID', () => {
    expect(() => createRecoveryWorkerContext('')).toThrow(
      'A trusted organization ID is required for recovery work.',
    );
  });

  it('rejects whitespace-only organization IDs', () => {
    expect(() => createRecoveryWorkerContext('   ')).toThrow(
      'A trusted organization ID is required for recovery work.',
    );
  });

  it('creates tenant-specific audit attribution', () => {
    const audit = recoveryWorkerAuditContext(organizationId);

    expect(audit.tenantId).toBe(organizationId);
    expect(audit.actorEmail).toBe(RECOVERY_WORKER_AUDIT_EMAIL);
    expect(audit.metadata).toEqual({
      actorType: 'system',
      worker: RECOVERY_WORKER_ID,
    });
  });

  it('does not allow audit attribution without a tenant', () => {
    expect(() => recoveryWorkerAuditContext('')).toThrow();
  });

  it('creates independent contexts for different organizations', () => {
    const first = createRecoveryWorkerContext(organizationId);
    const second = createRecoveryWorkerContext('507f191e810c19729de860ea');

    expect(first.organizationId).not.toBe(second.organizationId);
    expect(first.userId).toBe(second.userId);
    expect(first.roles).toEqual(second.roles);
  });
});