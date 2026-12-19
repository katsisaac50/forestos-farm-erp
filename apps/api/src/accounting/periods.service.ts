import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model } from 'mongoose';
import { AccountingPeriod, JournalEntry } from './accounting.schema';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { TrialBalanceService } from './trial-balance.service';

export type PeriodRow = {
  _id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  locked: boolean;
  lockedAt?: string;
  lockedBy?: string;
  closedAt?: string;
  closedBy?: string;
  reopenReason?: string;
  journalEntryCount: number;
  postedCount: number;
  unpostedCount: number;
};

@Injectable()
export class PeriodsService {
  constructor(
  @InjectModel(AccountingPeriod.name)
  private periods: Model<AccountingPeriod>,

  @InjectModel(JournalEntry.name)
  private entries: Model<JournalEntry>,

  private readonly trialBalance: TrialBalanceService,

  @InjectConnection()
  private readonly connection: Connection,
) {}

  async list(rawContext: OrganizationContext): Promise<PeriodRow[]> {
    const context = requireOrganizationContext(rawContext);
    const periods = await this.periods
      .find(organizationFilter(context))
      .sort({ periodStart: -1 })
      .lean();

    const result: PeriodRow[] = [];
    for (const p of periods) {
      const [journalEntryCount, postedCount] = await Promise.all([
        this.entries.countDocuments(
          organizationFilter(context, {
            date: { $gte: p.periodStart, $lte: p.periodEnd },
          }),
        ),
        this.entries.countDocuments(
          organizationFilter(context, {
            date: { $gte: p.periodStart, $lte: p.periodEnd },
            posted: true,
            voided: false,
          }),
        ),
      ]);
      result.push({
        _id: String(p._id),
        periodStart: (p.periodStart as Date).toISOString().slice(0, 10),
        periodEnd: (p.periodEnd as Date).toISOString().slice(0, 10),
        status: p.status,
        locked: p.locked,
        lockedAt: p.lockedAt ? (p.lockedAt as Date).toISOString() : undefined,
        lockedBy: p.lockedBy,
        closedAt: p.closedAt ? (p.closedAt as Date).toISOString() : undefined,
        closedBy: p.closedBy,
        reopenReason: p.reopenReason,
        journalEntryCount,
        postedCount,
        unpostedCount: journalEntryCount - postedCount,
      });
    }
    return result;
  }

  async lockPeriod(
  rawContext: OrganizationContext,
  year: number,
  month: number,
  actor: string,
): Promise<PeriodRow> {
  const context = requireOrganizationContext(rawContext);

  if (
    !Number.isInteger(year) ||
    year < 1 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new BadRequestException('A valid year and month are required.');
  }

  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

  const session = await this.connection.startSession();
  let periodId: string | undefined;

  try {
    await session.withTransaction(async () => {
      const period = await this.periods.findOneAndUpdate(
        organizationFilter(context, {
          periodStart: start,
          periodEnd: end,
        }),
        {
          $setOnInsert: organizationDocument(context, {
            periodStart: start,
            periodEnd: end,
            status: 'open',
            locked: false,
          }),
        },
        {
          new: true,
          upsert: true,
          setDefaultsOnInsert: true,
          session,
        },
      );

      if (!period) {
        throw new BadRequestException(
          'Unable to resolve the accounting period.',
        );
      }

      periodId = String(period._id);

      // Claim the period inside the transaction. Posting transactions
      // coordinate against this same document.
      const claim = await this.periods.updateOne(
        organizationFilter(context, {
          _id: period._id,
          locked: { $ne: true },
          status: { $in: ['open', null] },
        }),
        {
          $set: {
            status: 'closing',
          },
        },
        { session },
      );

      if (claim.matchedCount !== 1) {
        throw new BadRequestException(
          `Period ${start.toISOString().slice(0, 10)} is already locked or being closed.`,
        );
      }

      // Check 1: no unposted entries.
      const unposted = await this.entries.countDocuments(
        organizationFilter(context, {
          date: { $gte: start, $lte: end },
          posted: false,
          voided: false,
        }),
        { session },
      );

      if (unposted > 0) {
        throw new BadRequestException(
          `Cannot lock period: ${unposted} unposted journal ${
            unposted === 1 ? 'entry' : 'entries'
          } in this period. Post them first.`,
        );
      }

      // Check 2: validate the ledger using this same transaction.
      const tb = await this.trialBalance.generate(
        context,
        start,
        end,
        undefined,
        session,
      );

      if (!tb.balanced) {
        throw new BadRequestException(
          `Cannot lock period: trial balance is out of balance by ${tb.totals.difference} UGX ` +
          `for ${start.toISOString().slice(0, 10)}. Investigate journal entries before closing.`,
        );
      }

      const now = new Date();

      const closed = await this.periods.updateOne(
        organizationFilter(context, {
          _id: period._id,
          status: 'closing',
          locked: { $ne: true },
        }),
        {
          $set: {
            locked: true,
            lockedAt: now,
            lockedBy: actor,
            status: 'closed',
            closedAt: now,
            closedBy: actor,
          },
        },
        { session },
      );

      if (closed.matchedCount !== 1) {
        throw new BadRequestException(
          'The accounting period could not be finalized.',
        );
      }
    });
  } finally {
    await session.endSession();
  }

  if (!periodId) {
    throw new BadRequestException(
      'The accounting period was not successfully locked.',
    );
  }

  const row = (await this.list(rawContext)).find(
    (period) => period._id === periodId,
  );

  if (!row) {
    throw new NotFoundException('Locked period could not be retrieved.');
  }

  return row;
}

  async reopenPeriod(
  rawContext: OrganizationContext,
  id: string,
  reason: string,
  actor: string,
): Promise<PeriodRow> {
  const context = requireOrganizationContext(rawContext);

  if (!reason || reason.trim().length < 10) {
    throw new BadRequestException(
      'Reopen reason must be at least 10 characters.',
    );
  }

  const result = await this.periods.updateOne(
    organizationFilter(context, {
      _id: id,
      locked: true,
      status: 'closed',
    }),
    {
      $set: {
        locked: false,
        status: 'open',
        reopenReason: `${new Date().toISOString()} - ${actor}: ${reason.trim()}`,
      },
    },
  );

  if (result.matchedCount !== 1) {
    const period = await this.periods.findOne(
      organizationFilter(context, { _id: id }),
    );

    if (!period) {
      throw new NotFoundException('Period not found');
    }

    throw new BadRequestException(
      'Period is already open or is not in a closed state.',
    );
  }

  // Preserve lockedAt and closedAt as the historical audit trail.
  const row = (await this.list(rawContext)).find(
    (period) => period._id === String(id),
  );

  if (!row) {
    throw new NotFoundException('Reopened period could not be retrieved.');
  }

  return row;
}
}