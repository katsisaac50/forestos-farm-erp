import { Injectable, Logger } from '@nestjs/common';
import { OrganizationContext } from '../organizations/organization-context';
import { PostingService } from '../accounting/posting.service';
import { ClientSession } from 'mongoose';
import { UnitOfWork } from '../common/unit-of-work';

export type HiveLedgerSnapshot = {
  hiveObjectId: string;
  hiveId: string;
  honeyHarvestedKg: number;
  fairValuePerKgUgx: number;
  purchaseCostUgx: number;
  biologicalAssetValueUgx: number;
  createdBy: string;
};

/**
 * Idempotency contract:
 *   hive:<id>:acquisition        — fires once
 *   hive:<id>:harvest:<cumKg>    — fires once per cumulative harvest milestone
 *   hive:<id>:loss:<cumKg>       — mirror for downward adjustments
 */
@Injectable()
export class ApiaryGlService {
  private readonly logger = new Logger(ApiaryGlService.name);

  static readonly ACC = {
    CASH: '1000',
    HONEY_INVENTORY: '1210',
    BEE_COLONIES: '1310',
    AP: '2000',
    BA_LOSS: '6120',
    REVAL_SURPLUS: '3110',   // ← add
  } as const;

  constructor(private readonly posting: PostingService,
    private readonly uow: UnitOfWork, 
  ) {}

  async postAcquisition(context: OrganizationContext, hive: HiveLedgerSnapshot): Promise<void> {
    if (hive.purchaseCostUgx <= 0) return;
    await this.posting.post(context, {
      date: new Date(),
      description: `Hive acquisition: ${hive.hiveId}`,
      sourceType: 'HiveAcquisition',
      sourceId: `hive:${hive.hiveObjectId}:acquisition`,
      createdBy: hive.createdBy || 'system',
      lines: [
        { accountCode: ApiaryGlService.ACC.BEE_COLONIES, debit: hive.purchaseCostUgx, memo: `Colony ${hive.hiveId}` },
        { accountCode: ApiaryGlService.ACC.CASH, credit: hive.purchaseCostUgx, memo: 'Cash / bank' },
      ],
    });
  }

  async postHarvest(
    context: OrganizationContext,
    hive: HiveLedgerSnapshot,
    deltaKg: number,
    cumulativeKgAfter: number,
  ): Promise<void> {
    if (deltaKg === 0) return;
    const fv = hive.fairValuePerKgUgx;
    if (fv <= 0) {
      this.logger.warn(`Skipping GL for hive ${hive.hiveId}: no fair value set`);
      return;
    }
    const value = Math.round(Math.abs(deltaKg) * fv);
    if (value <= 0) return;

    const isHarvest = deltaKg > 0;
    const direction = isHarvest ? 'harvest' : 'loss';
    const sourceId = `hive:${hive.hiveObjectId}:${direction}:${cumulativeKgAfter}`;

    await this.posting.post(context, {
      date: new Date(),
      description: isHarvest
        ? `Honey harvest: ${hive.hiveId} +${deltaKg} kg`
        : `Honey loss/correction: ${hive.hiveId} ${deltaKg} kg`,
      sourceType: isHarvest ? 'HoneyHarvest' : 'HoneyLoss',
      sourceId,
      createdBy: hive.createdBy || 'system',
      lines: isHarvest
        ? [
            { accountCode: ApiaryGlService.ACC.HONEY_INVENTORY, debit: value, memo: `${deltaKg} kg @ ${fv}/kg` },
            { accountCode: ApiaryGlService.ACC.BEE_COLONIES, credit: value, memo: `Colony ${hive.hiveId}` },
          ]
        : [
            { accountCode: ApiaryGlService.ACC.BA_LOSS, debit: value, memo: `Loss ${Math.abs(deltaKg)} kg @ ${fv}/kg` },
            { accountCode: ApiaryGlService.ACC.BEE_COLONIES, credit: value, memo: `Colony ${hive.hiveId}` },
          ],
    });

    this.logger.log(
      `Posted ${direction} GL hive=${hive.hiveId} Δ${deltaKg}kg cum=${cumulativeKgAfter}kg value=${value}`,
    );
  }

    // ── Transaction-aware variants ────────────────────────────────────────
  // Callers that already own a MongoDB session use these. They never start,
  // commit, or end a transaction — the caller's UnitOfWork handles that.

  async postAcquisitionInTransaction(
    context: OrganizationContext,
    hive: HiveLedgerSnapshot,
    session: ClientSession,
  ): Promise<void> {
    if (hive.purchaseCostUgx <= 0) return;
    await this.posting.postInTransaction(context, {
      date: new Date(),
      description: `Hive acquisition: ${hive.hiveId}`,
      sourceType: 'HiveAcquisition',
      sourceId: `hive:${hive.hiveObjectId}:acquisition`,
      createdBy: hive.createdBy || 'system',
      lines: [
        { accountCode: ApiaryGlService.ACC.BEE_COLONIES, debit: hive.purchaseCostUgx },
        { accountCode: ApiaryGlService.ACC.CASH, credit: hive.purchaseCostUgx },
      ],
    }, session);
  }

  async postHarvestInTransaction(
    context: OrganizationContext,
    hive: HiveLedgerSnapshot,
    deltaKg: number,
    cumulativeKgAfter: number,
    session: ClientSession,
  ): Promise<void> {
    if (deltaKg === 0) return;
    const fv = hive.fairValuePerKgUgx;
    if (fv <= 0) return;
    const value = Math.round(Math.abs(deltaKg) * fv);
    if (value <= 0) return;

    const isHarvest = deltaKg > 0;
    const direction = isHarvest ? 'harvest' : 'loss';
    const sourceId = `hive:${hive.hiveObjectId}:${direction}:${cumulativeKgAfter}`;

    await this.posting.postInTransaction(context, {
      date: new Date(),
      description: isHarvest
        ? `Honey harvest: ${hive.hiveId} +${deltaKg} kg`
        : `Honey loss: ${hive.hiveId} ${deltaKg} kg`,
      sourceType: isHarvest ? 'HoneyHarvest' : 'HoneyLoss',
      sourceId,
      createdBy: hive.createdBy || 'system',
      lines: isHarvest
        ? [
            { accountCode: ApiaryGlService.ACC.HONEY_INVENTORY, debit: value },
            { accountCode: ApiaryGlService.ACC.BEE_COLONIES, credit: value },
          ]
        : [
            { accountCode: ApiaryGlService.ACC.BA_LOSS, debit: value },
            { accountCode: ApiaryGlService.ACC.BEE_COLONIES, credit: value },
          ],
    }, session);
  }

  async postRevaluationInTransaction(
    context: OrganizationContext,
    hive: HiveLedgerSnapshot,
    deltaValueUgx: number,
    revalSeq: number,
    newFv: number,
    session: ClientSession,
  ): Promise<void> {
    const value = Math.round(Math.abs(deltaValueUgx));
    if (value <= 0) return;
    const isGain = deltaValueUgx > 0;

    await this.posting.postInTransaction(context, {
      date: new Date(),
      description: isGain
        ? `Revaluation gain: ${hive.hiveId} → ${newFv}/kg`
        : `Revaluation loss: ${hive.hiveId} → ${newFv}/kg`,
      sourceType: isGain ? 'HiveRevaluationGain' : 'HiveRevaluationLoss',
      sourceId: `hive:${hive.hiveObjectId}:reval:${revalSeq}`,
      createdBy: hive.createdBy || 'system',
      lines: isGain
        ? [
            { accountCode: ApiaryGlService.ACC.BEE_COLONIES, debit: value },
            { accountCode: ApiaryGlService.ACC.REVAL_SURPLUS, credit: value },
          ]
        : [
            { accountCode: ApiaryGlService.ACC.BA_LOSS, debit: value },
            { accountCode: ApiaryGlService.ACC.BEE_COLONIES, credit: value },
          ],
    }, session);
  }

  async postDisposalInTransaction(
    context: OrganizationContext,
    hive: HiveLedgerSnapshot,
    reason: string,
    session: ClientSession,
  ): Promise<void> {
    const value = hive.biologicalAssetValueUgx;
    if (value <= 0) return;

    await this.posting.postInTransaction(context, {
      date: new Date(),
      description: `Hive disposed: ${hive.hiveId} — ${reason}`,
      sourceType: 'HiveDisposal',
      sourceId: `hive:${hive.hiveObjectId}:disposal`,
      createdBy: hive.createdBy || 'system',
      lines: [
        { accountCode: ApiaryGlService.ACC.BA_LOSS, debit: value },
        { accountCode: ApiaryGlService.ACC.BEE_COLONIES, credit: value },
      ],
    }, session);
  }
}