import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import {
  WorkflowEvent,
  WorkflowEventDocument,
} from './workflow-event.schema';

import { InventoryControlService } from '../inventory-control/inventory-control.service';

import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';

import {
  organizationDocument,
  organizationFilter,
} from '../organizations/organization-scope';

const eventTypes = [
  'procurement_receipt',
  'maintenance_parts_issue',
  'nursery_stock_receipt',
  'nursery_dispatch',
  'manual_adjustment',
];

const allowedMovementTypes = [
  'receipt',
  'issue',
  'adjustment_increase',
  'adjustment_decrease',
  'write_off',
];

function positive(v: any, label: string, min = 0.001) {
  const n = Number(v);

  if (!Number.isFinite(n) || n < min) {
    throw new BadRequestException(`${label} must be >= ${min}`);
  }

  return n;
}

function validDate(v: any) {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    Number.isNaN(Date.parse(v))
  ) {
    throw new BadRequestException('movementDate must be YYYY-MM-DD');
  }

  return v;
}

function eventCode() {
  return `WF-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase()}`;
}

@Injectable()
export class IntegrationWorkflowsService {
  constructor(
    @InjectModel(WorkflowEvent.name)
    private events: Model<WorkflowEventDocument>,
    private inventory: InventoryControlService,
  ) {}

  async dashboard(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    const [
      pending,
      processing,
      processed,
      failed,
      cancelled,
      recent,
    ] = await Promise.all([
      this.events.countDocuments(
        organizationFilter(context, { status: 'pending' }),
      ),
      this.events.countDocuments(
        organizationFilter(context, { status: 'processing' }),
      ),
      this.events.countDocuments(
        organizationFilter(context, { status: 'processed' }),
      ),
      this.events.countDocuments(
        organizationFilter(context, { status: 'failed' }),
      ),
      this.events.countDocuments(
        organizationFilter(context, { status: 'cancelled' }),
      ),
      this.events
        .find(organizationFilter(context))
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
    ]);

    return {
      totals: {
        pending,
        processing,
        processed,
        failed,
        cancelled,
        total: pending + processing + processed + failed + cancelled,
      },
      recent,
    };
  }

  async list(rawContext: OrganizationContext, q: any = {}) {
    const context = requireOrganizationContext(rawContext);

    const filters: any = organizationFilter(context);

    if (
      q.status &&
      ['pending', 'processing', 'processed', 'failed', 'cancelled'].includes(
        q.status,
      )
    ) {
      filters.status = q.status;
    }

    return this.events
      .find(filters)
      .sort({ createdAt: -1 })
      .limit(300)
      .lean();
  }

  async create(rawContext: OrganizationContext, b: any) {
    const context = requireOrganizationContext(rawContext);

    if (!eventTypes.includes(b?.eventType)) {
      throw new BadRequestException('Invalid eventType');
    }

    if (!b?.stockItemId) {
      throw new BadRequestException('stockItemId is required');
    }

    const quantity = positive(b.quantity, 'quantity');
    const movementDate = validDate(b.movementDate);

    let movementType: string;

    if (
      b.eventType === 'procurement_receipt' ||
      b.eventType === 'nursery_stock_receipt'
    ) {
      movementType = 'receipt';
    } else if (
      b.eventType === 'maintenance_parts_issue' ||
      b.eventType === 'nursery_dispatch'
    ) {
      movementType = 'issue';
    } else {
      movementType = b.movementType;

      if (!allowedMovementTypes.includes(movementType)) {
        throw new BadRequestException(
          'Choose a valid movementType for a manual adjustment',
        );
      }
    }

    if (['receipt', 'adjustment_increase'].includes(movementType)) {
      positive(b.unitCostUgx ?? 0, 'unitCostUgx', 0);
    }

    const itemList = await this.inventory.listItems(context);

    const item = itemList.find(
      (x: any) => String(x._id) === String(b.stockItemId),
    );

    if (!item) {
      throw new NotFoundException('Stock item not found');
    }

    const payload = organizationDocument(context, {
      eventCode: eventCode(),
      eventType: b.eventType,
      sourceModule: String(b.sourceModule || b.eventType).slice(0, 80),
      sourceRecordId: String(b.sourceRecordId || '').slice(0, 120),
      sourceReference: String(b.sourceReference || '').slice(0, 120),
      stockItemId: String(b.stockItemId),
      quantity,
      movementType,
      unitCostUgx: positive(
        b.unitCostUgx ?? item.averageUnitCostUgx,
        'unitCostUgx',
        0,
      ),
      movementDate,
      reason: String(b.reason || '').slice(0, 500),
      status: 'pending',
      createdBy: context.userId,
    });

    return this.events.create(payload);
  }

  async process(rawContext: OrganizationContext, id: string) {
    const context = requireOrganizationContext(rawContext);

    const current = await this.events.findOne(
      organizationFilter(context, { _id: id }),
    );

    if (!current) {
      throw new NotFoundException('Workflow event not found');
    }

    if (current.status === 'processed') {
      return current;
    }

    if (current.status === 'cancelled') {
      throw new ConflictException('Cancelled events cannot be processed');
    }

    if (current.status === 'processing') {
      throw new ConflictException('This event is already being processed');
    }

    const claimed = await this.events.findOneAndUpdate(
      organizationFilter(context, {
        _id: id,
        status: { $in: ['pending', 'failed'] },
      }),
      {
        $set: {
          status: 'processing',
          errorMessage: '',
        },
      },
      { new: true },
    );

    if (!claimed) {
      throw new ConflictException(
        'Event status changed; refresh and try again',
      );
    }

    try {
      // Prevent duplicate stock posting after a partial failure.
      const existing = await this.inventory.findMovementByCode(
        context,
        claimed.eventCode,
      );

      let resultNote: string;

      if (existing) {
        resultNote =
          `Existing stock movement ${claimed.eventCode} found; ` +
          'duplicate posting prevented.';
      } else {
        const movement = await this.inventory.postMovement(
          context,
          {
            itemId: claimed.stockItemId,
            movementCode: claimed.eventCode,
            movementType: claimed.movementType,
            movementDate: claimed.movementDate,
            quantity: claimed.quantity,
            unitCostUgx: claimed.unitCostUgx,
            referenceType: claimed.sourceModule,
            referenceCode:
              claimed.sourceReference ||
              claimed.sourceRecordId ||
              claimed.eventCode,
            reason:
              claimed.reason || `Workflow event ${claimed.eventCode}`,
          },
          context.userId,
        );

        resultNote = `Stock movement ${movement.movementCode} posted.`;
      }

      const updated = await this.events.findOneAndUpdate(
        organizationFilter(context, {
          _id: id,
          status: 'processing',
        }),
        {
          $set: {
            status: 'processed',
            resultNote,
            processedBy: context.userId,
            processedAt: new Date(),
            errorMessage: '',
          },
        },
        { new: true },
      );

      if (!updated) {
        throw new ConflictException(
          'Workflow event changed during processing',
        );
      }

      return updated;
    } catch (e: any) {
      await this.events.updateOne(
        organizationFilter(context, {
          _id: id,
          status: 'processing',
        }),
        {
          $set: {
            status: 'failed',
            errorMessage: String(
              e?.message || 'Processing failed',
            ).slice(0, 1000),
          },
        },
      );

      throw e;
    }
  }

  async cancel(rawContext: OrganizationContext, id: string) {
    const context = requireOrganizationContext(rawContext);

    const event = await this.events.findOne(
      organizationFilter(context, { _id: id }),
    );

    if (!event) {
      throw new NotFoundException('Workflow event not found');
    }

    if (event.status === 'processed' || event.status === 'processing') {
      throw new ConflictException(
        'Processed or processing events cannot be cancelled',
      );
    }

    if (event.status === 'cancelled') {
      return event;
    }

    const updated = await this.events.findOneAndUpdate(
      organizationFilter(context, {
        _id: id,
        status: event.status,
      }),
      {
        $set: {
          status: 'cancelled',
          resultNote: `Cancelled by ${context.userId}`,
        },
      },
      { new: true },
    );

    if (!updated) {
      throw new ConflictException(
        'Workflow event changed; refresh and try again',
      );
    }

    return updated;
  }
}