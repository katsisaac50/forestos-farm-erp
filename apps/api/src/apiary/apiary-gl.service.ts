import { Injectable, Logger } from '@nestjs/common';
import { OrganizationContext } from '../organizations/organization-context';
import { PostingService } from '../accounting/posting.service';

export type HiveLedgerSnapshot = {
  hiveObjectId: string;
  hiveId: string;
  honeyHarvestedKg: number;
  fairValuePerKgUgx: number;
  purchaseCostUgx: number;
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
  } as const;

  constructor(private readonly posting: PostingService) {}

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
}