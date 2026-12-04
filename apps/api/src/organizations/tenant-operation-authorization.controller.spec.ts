import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ProcurementController } from '../procurement/procurement.controller';
import { WorkforceController } from '../workforce/workforce.controller';
import { MaintenanceController } from '../maintenance/maintenance.controller';
import { RegistryPersistenceController } from '../registry-persistence/registry-persistence.controller';

describe('Tenant operation authorization controllers', () => {
  const requestedOrgId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const canonicalOrgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const req: any = {
    user: {
      sub: userId,
      email: 'owner@example.com',
      role: 'owner',
    },
  };

  const context = {
    organizationId: canonicalOrgId,
    userId,
    roles: ['owner'],
  };

  const makeService = (names: string[]) =>
    names.reduce((result: any, name) => {
      result[name] = jest.fn().mockResolvedValue({});
      return result;
    }, {});

  const makeAccess = () => ({
    resolveContext: jest.fn().mockResolvedValue(context),
  });

  async function verifyEndpointMatrix(
    access: any,
    service: any,
    endpoints: Array<{
      name: string;
      serviceMethod: string;
      organizationArgumentIndex: number;
      invoke: () => Promise<any>;
    }>,
  ) {
    for (const endpoint of endpoints) {
      jest.clearAllMocks();

      await endpoint.invoke();

      expect(access.resolveContext).toHaveBeenCalledTimes(1);
      expect(access.resolveContext).toHaveBeenCalledWith(
        userId,
        requestedOrgId,
      );

      const calls = service[endpoint.serviceMethod].mock.calls;
      expect(calls).toHaveLength(1);
      expect(calls[0][endpoint.organizationArgumentIndex]).toBe(
        canonicalOrgId,
      );
    }
  }

  describe('ProcurementController', () => {
    let service: any;
    let access: any;
    let controller: ProcurementController;

    beforeEach(() => {
      service = makeService([
        'dashboard',
        'listSuppliers',
        'createSupplier',
        'updateSupplier',
        'listRequests',
        'createRequest',
        'updateRequest',
        'listOrders',
        'createOrder',
        'updateOrder',
        'listReceipts',
        'createReceipt',
      ]);
      access = makeAccess();
      controller = new ProcurementController(service, access);
    });

    it('resolves membership for all 12 operations and forwards the canonical organization ID', async () => {
      const body = { name: 'Test' };
      const endpoints = [
        { name: 'dashboard', serviceMethod: 'dashboard', organizationArgumentIndex: 0, invoke: () => controller.dashboard(req, requestedOrgId) },
        { name: 'suppliers', serviceMethod: 'listSuppliers', organizationArgumentIndex: 1, invoke: () => controller.suppliers(req, {}, requestedOrgId) },
        { name: 'createSupplier', serviceMethod: 'createSupplier', organizationArgumentIndex: 2, invoke: () => controller.createSupplier(body, req, requestedOrgId) },
        { name: 'updateSupplier', serviceMethod: 'updateSupplier', organizationArgumentIndex: 2, invoke: () => controller.updateSupplier('id-1', body, req, requestedOrgId) },
        { name: 'requests', serviceMethod: 'listRequests', organizationArgumentIndex: 0, invoke: () => controller.requests(req, requestedOrgId) },
        { name: 'createRequest', serviceMethod: 'createRequest', organizationArgumentIndex: 2, invoke: () => controller.createRequest(body, req, requestedOrgId) },
        { name: 'updateRequest', serviceMethod: 'updateRequest', organizationArgumentIndex: 2, invoke: () => controller.updateRequest('id-1', body, req, requestedOrgId) },
        { name: 'orders', serviceMethod: 'listOrders', organizationArgumentIndex: 0, invoke: () => controller.orders(req, requestedOrgId) },
        { name: 'createOrder', serviceMethod: 'createOrder', organizationArgumentIndex: 2, invoke: () => controller.createOrder(body, req, requestedOrgId) },
        { name: 'updateOrder', serviceMethod: 'updateOrder', organizationArgumentIndex: 2, invoke: () => controller.updateOrder('id-1', body, req, requestedOrgId) },
        { name: 'receipts', serviceMethod: 'listReceipts', organizationArgumentIndex: 1, invoke: () => controller.receipts(req, 'order-1', requestedOrgId) },
        { name: 'createReceipt', serviceMethod: 'createReceipt', organizationArgumentIndex: 2, invoke: () => controller.createReceipt(body, req, requestedOrgId) },
      ];

      await verifyEndpointMatrix(access, service, endpoints);
    });

    it('rejects a missing organization header before calling the service', async () => {
      await expect(controller.dashboard(req, undefined)).rejects.toThrow(BadRequestException);
      expect(access.resolveContext).not.toHaveBeenCalled();
      expect(service.dashboard).not.toHaveBeenCalled();
    });

    it('does not call the service when membership is rejected', async () => {
      access.resolveContext.mockRejectedValue(new ForbiddenException());

      await expect(controller.createOrder({}, req, requestedOrgId)).rejects.toThrow(ForbiddenException);

      expect(service.createOrder).not.toHaveBeenCalled();
    });
  });

  describe('WorkforceController', () => {
    let service: any;
    let access: any;
    let controller: WorkforceController;

    beforeEach(() => {
      service = makeService([
        'dashboard',
        'listWorkers',
        'createWorker',
        'listTasks',
        'createTask',
        'updateTask',
        'listEntries',
        'createEntry',
      ]);
      access = makeAccess();
      controller = new WorkforceController(service, access);
    });

    it('resolves membership for all 8 operations and forwards the canonical organization ID', async () => {
      const body = { name: 'Test' };
      const endpoints = [
        { name: 'dashboard', serviceMethod: 'dashboard', organizationArgumentIndex: 0, invoke: () => controller.dashboard(req, requestedOrgId) },
        { name: 'workers', serviceMethod: 'listWorkers', organizationArgumentIndex: 0, invoke: () => controller.workers(req, requestedOrgId) },
        { name: 'createWorker', serviceMethod: 'createWorker', organizationArgumentIndex: 2, invoke: () => controller.createWorker(body, req, requestedOrgId) },
        { name: 'tasks', serviceMethod: 'listTasks', organizationArgumentIndex: 0, invoke: () => controller.tasks(req, requestedOrgId) },
        { name: 'createTask', serviceMethod: 'createTask', organizationArgumentIndex: 2, invoke: () => controller.createTask(body, req, requestedOrgId) },
        { name: 'updateTask', serviceMethod: 'updateTask', organizationArgumentIndex: 3, invoke: () => controller.updateTask('task-1', body, req, requestedOrgId) },
        { name: 'entries', serviceMethod: 'listEntries', organizationArgumentIndex: 0, invoke: () => controller.entries(req, 'task-1', requestedOrgId) },
        { name: 'createEntry', serviceMethod: 'createEntry', organizationArgumentIndex: 2, invoke: () => controller.createEntry(body, req, requestedOrgId) },
      ];

      await verifyEndpointMatrix(access, service, endpoints);
    });

    it('rejects a missing organization header before calling the service', async () => {
      await expect(controller.workers(req, undefined)).rejects.toThrow(BadRequestException);
      expect(access.resolveContext).not.toHaveBeenCalled();
      expect(service.listWorkers).not.toHaveBeenCalled();
    });

    it('does not call the service when membership is rejected', async () => {
      access.resolveContext.mockRejectedValue(new ForbiddenException());

      await expect(controller.createTask({}, req, requestedOrgId)).rejects.toThrow(ForbiddenException);

      expect(service.createTask).not.toHaveBeenCalled();
    });
  });

  describe('MaintenanceController', () => {
    let service: any;
    let access: any;
    let controller: MaintenanceController;

    beforeEach(() => {
      service = makeService([
        'dashboard',
        'listAssets',
        'createAsset',
        'updateAsset',
        'listRecords',
        'createRecord',
        'updateRecord',
        'listParts',
        'createPart',
        'adjustPart',
      ]);
      access = makeAccess();
      controller = new MaintenanceController(service, access);
    });

    it('resolves membership for all 10 operations and forwards the canonical organization ID', async () => {
      const body = { name: 'Test' };
      const endpoints = [
        { name: 'dashboard', serviceMethod: 'dashboard', organizationArgumentIndex: 0, invoke: () => controller.dashboard(req, requestedOrgId) },
        { name: 'assets', serviceMethod: 'listAssets', organizationArgumentIndex: 0, invoke: () => controller.assets(req, {}, requestedOrgId) },
        { name: 'createAsset', serviceMethod: 'createAsset', organizationArgumentIndex: 2, invoke: () => controller.createAsset(body, req, requestedOrgId) },
        { name: 'updateAsset', serviceMethod: 'updateAsset', organizationArgumentIndex: 2, invoke: () => controller.updateAsset('asset-1', body, req, requestedOrgId) },
        { name: 'records', serviceMethod: 'listRecords', organizationArgumentIndex: 0, invoke: () => controller.records(req, 'asset-1', requestedOrgId) },
        { name: 'createRecord', serviceMethod: 'createRecord', organizationArgumentIndex: 2, invoke: () => controller.createRecord(body, req, requestedOrgId) },
        { name: 'updateRecord', serviceMethod: 'updateRecord', organizationArgumentIndex: 3, invoke: () => controller.updateRecord('record-1', body, req, requestedOrgId) },
        { name: 'parts', serviceMethod: 'listParts', organizationArgumentIndex: 0, invoke: () => controller.parts(req, requestedOrgId) },
        { name: 'createPart', serviceMethod: 'createPart', organizationArgumentIndex: 2, invoke: () => controller.createPart(body, req, requestedOrgId) },
        { name: 'adjustPart', serviceMethod: 'adjustPart', organizationArgumentIndex: 3, invoke: () => controller.adjustPart('part-1', body, req, requestedOrgId) },
      ];

      await verifyEndpointMatrix(access, service, endpoints);
    });

    it('rejects a missing organization header before calling the service', async () => {
      await expect(controller.parts(req, undefined)).rejects.toThrow(BadRequestException);
      expect(access.resolveContext).not.toHaveBeenCalled();
      expect(service.listParts).not.toHaveBeenCalled();
    });

    it('does not call the service when membership is rejected', async () => {
      access.resolveContext.mockRejectedValue(new ForbiddenException());

      await expect(controller.createAsset({}, req, requestedOrgId)).rejects.toThrow(ForbiddenException);

      expect(service.createAsset).not.toHaveBeenCalled();
    });
  });

  describe('RegistryPersistenceController', () => {
    let service: any;
    let access: any;
    let controller: RegistryPersistenceController;

    beforeEach(() => {
      service = makeService(['commit']);
      access = makeAccess();
      controller = new RegistryPersistenceController(service, access);
    });

    it('resolves active membership and forwards the canonical organization ID', async () => {
      const body: any = { batchId: 'batch-1' };

      await controller.commit(req, requestedOrgId, body);

      expect(access.resolveContext).toHaveBeenCalledWith(userId, requestedOrgId);
      expect(service.commit).toHaveBeenCalledWith(canonicalOrgId, body);
    });

    it('rejects a missing organization header before calling the service', async () => {
      await expect(controller.commit(req, undefined, {} as any)).rejects.toThrow(BadRequestException);
      expect(access.resolveContext).not.toHaveBeenCalled();
      expect(service.commit).not.toHaveBeenCalled();
    });

    it('does not commit when membership is rejected', async () => {
      access.resolveContext.mockRejectedValue(new ForbiddenException());

      await expect(controller.commit(req, requestedOrgId, {} as any)).rejects.toThrow(ForbiddenException);

      expect(service.commit).not.toHaveBeenCalled();
    });
  });
});