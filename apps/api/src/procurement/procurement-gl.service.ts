import { Injectable, Logger } from '@nestjs/common';
import { ClientSession } from 'mongoose';
import { PostingService } from '../accounting/posting.service';
import { OrganizationContext } from '../organizations/organization-context';
import { UnitOfWork } from '../common/unit-of-work';

@Injectable()
export class ProcurementGlService {
  private readonly logger = new Logger(ProcurementGlService.name);

  constructor(
    private readonly posting: PostingService,
    private readonly uow: UnitOfWork,
  ) {}

  /** Single-post wrapper (for scripts and any caller not inside a transaction). */
  async postReceipt(
    context: OrganizationContext,
    receipt: any,
    receiptLines: any[],
    orderLines: any[],
  ): Promise<void> {
    return this.uow.run((s) =>
      this.postReceiptInTransaction(context, receipt, receiptLines, orderLines, s),
    );
  }

  /** Transaction-aware variant — used by ProcurementService inside uow.run. */
  async postReceiptInTransaction(
    context: OrganizationContext,
    receipt: any,
    receiptLines: any[],
    orderLines: any[],
    session: ClientSession,
  ): Promise<void> {
    if (receipt.status === 'rejected') return;

    const lineMap = new Map(orderLines.map((l) => [String(l._id), l]));
    const total = receiptLines.reduce((s, rl) => {
      const ol = lineMap.get(String(rl.orderLineId));
      return s + rl.quantityReceived * (ol?.unitPriceUgx ?? 0);
    }, 0);

    if (total <= 0) return;

    const debitAccount = this.accountForReceiptLines(receiptLines, orderLines);

    await this.posting.postInTransaction(
      context,
      {
        date: new Date(receipt.receivedDate),
        description: `Goods receipt: ${receipt.receiptCode}`,
        sourceType: 'GoodsReceipt',
        sourceId: String(receipt._id),
        createdBy: receipt.createdBy || 'system',
        lines: [
          { accountCode: debitAccount, debit: total, memo: `Received ${receiptLines.length} line(s)` },
          { accountCode: '2000', credit: total, memo: `Payable for ${receipt.receiptCode}` },
        ],
      },
      session,
    );

    this.logger.log(`Posted GL for receipt ${receipt.receiptCode}: ${total} UGX`);
  }

  private accountForReceiptLines(receiptLines: any[], orderLines: any[]): string {
    const lineMap = new Map(orderLines.map((l) => [String(l._id), l]));
    const codes = new Set(
      receiptLines.map((rl) => {
        const ol = lineMap.get(String(rl.orderLineId));
        return this.accountForItem(ol?.itemName ?? '', ol?.itemCode ?? '', ol?.itemType ?? 'supplies');
      }),
    );
    if (codes.size === 1) return [...codes][0];
    return '1230';
  }

  /**
   * Account mapping priority:
   *   1. Explicit itemType (new)  — 'hive' → 1310, 'seedling' → 1200, etc.
   *   2. Item name / code regex   — legacy fallback for unmigrated data
   *   3. Safe default             — 1230 Supplies
   */
  private accountForItem(itemName: string, itemCode: string, itemType: string): string {
    switch (itemType) {
      case 'hive':      return '1310';  // Biological Assets: Bee Colonies
      case 'seedling':  return '1200';  // Inventory: Seedlings
      case 'timber':    return '1220';  // Inventory: Timber
      case 'equipment': return '1400';  // PPE: Equipment
      // 'supplies' falls through to regex
    }

    const t = `${itemName} ${itemCode}`.toLowerCase();
    if (/seedling|sapling|nursery|plant/.test(t)) return '1200';
    if (/honey|jar|bottle/.test(t)) return '1210';
    if (/fuel|diesel|petrol|benzene/.test(t)) return '6210';
    if (/tool|equipment|machinery|chainsaw/.test(t)) return '6200';
    if (/fertilis|fertiliz|chemical|herbicide|pesticide|dung|compost/.test(t)) return '6110';
    return '1230';
  }
}