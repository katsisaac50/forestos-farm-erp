import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import {
  AccountingPeriod,
  ChartOfAccount,
  JournalEntry,
  JournalLine,
} from './accounting.schema';
import { JournalSequence } from './journal-sequence.schema';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import {
  DuplicateSourceError,
  JournalNumberCollisionError,
  LockedPeriodError,
  UnbalancedEntryError,
  UnknownAccountsError,
} from './accounting.errors';

export type JournalLineInput = {
  accountCode: string;
  debit?: number;
  credit?: number;
  memo?: string;
  businessLine?: string;
  counterparty?: string;
};

export type PostEntryInput = {
  date: Date;
  description: string;
  sourceType: string;
  /** MUST be deterministic (e.g. `hive:<id>:harvest:<cumulativeKg>`). */
  sourceId: string;
  createdBy: string;
  lines: JournalLineInput[];
};

@Injectable()
export class PostingService {
  private readonly logger = new Logger(PostingService.name);

  constructor(
    @InjectModel(JournalEntry.name) private entries: Model<JournalEntry>,
    @InjectModel(JournalLine.name) private lines: Model<JournalLine>,
    @InjectModel(ChartOfAccount.name) private accounts: Model<ChartOfAccount>,
    @InjectModel(AccountingPeriod.name) private periods: Model<AccountingPeriod>,
    @InjectModel(JournalSequence.name) private sequences: Model<JournalSequence>,
    @InjectConnection() private connection: Connection,
  ) {}

  async post(rawContext: OrganizationContext, input: PostEntryInput): Promise<JournalEntry> {
    const context = requireOrganizationContext(rawContext);
    this.validateLines(input.lines);

    // Fast path — already posted for this source.
    const existing = await this.entries
      .findOne(organizationFilter(context, { sourceType: input.sourceType, sourceId: input.sourceId }))
      .lean();
    if (existing) {
      await this.healOrphanLines(context, existing, input);
      return existing;
    }

    const accountByCode = await this.resolveAccounts(context, input.lines);

    const session = await this.connection.startSession();
    try {
      let entry: any;
      await session.withTransaction(async () => {
        await this.assertPeriodOpen(context, input.date, session);
        const journalNumber = await this.nextJournalNumber(context, input.date, session);

        const created = await this.entries.create(
          [
            organizationDocument(context, {
              journalNumber,
              date: input.date,
              description: input.description,
              sourceType: input.sourceType,
              sourceId: input.sourceId,
              createdBy: input.createdBy,
              posted: true,
              postedAt: new Date(),
              postedBy: input.createdBy,
            }),
          ],
          { session },
        );
        entry = created[0];

        await this.lines.insertMany(
          input.lines.map((l) => ({
            organizationId: context.organizationId,
            journalEntryId: entry._id,
            accountId: accountByCode.get(l.accountCode)!._id,
            accountCode: l.accountCode,
            debit: l.debit ?? 0,
            credit: l.credit ?? 0,
            memo: l.memo,
            businessLine: l.businessLine,
            counterparty: l.counterparty,
          })),
          { session },
        );
      });
      return entry.toObject();
    } catch (e: any) {
      if (e?.code === 11000) {
        if (this.isDuplicateOn(e, 'sourceId')) throw new DuplicateSourceError(input.sourceType, input.sourceId);
        if (this.isDuplicateOn(e, 'journalNumber')) throw new JournalNumberCollisionError();
      }
      throw e;
    } finally {
      await session.endSession();
    }
  }

  async ensurePeriod(context: OrganizationContext, date: Date) {
    const ctx = requireOrganizationContext(context);
    const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
    const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59, 999));
    const existing = await this.periods.findOne(
      organizationFilter(ctx, { periodStart: start, periodEnd: end }),
    );
    if (existing) return existing.toObject();
    const created = await this.periods.create(
      organizationDocument(ctx, { periodStart: start, periodEnd: end, status: 'open', locked: false }),
    );
    return created.toObject();
  }

  private validateLines(lines: JournalLineInput[]): void {
    if (!lines || lines.length < 2) {
      throw new BadRequestException('Journal entry must have at least 2 lines');
    }
    let debit = 0;
    let credit = 0;
    for (const l of lines) {
      const d = l.debit ?? 0;
      const c = l.credit ?? 0;
      if (d < 0 || c < 0) throw new BadRequestException('Debit and credit amounts must be non-negative');
      if (d > 0 && c > 0) throw new BadRequestException('A line must have either debit or credit, not both');
      debit += d;
      credit += c;
    }
    if (Math.abs(debit - credit) > 0.005) throw new UnbalancedEntryError(debit, credit);
  }

  private async resolveAccounts(
    context: OrganizationContext,
    lines: JournalLineInput[],
  ): Promise<Map<string, any>> {
    const codes = Array.from(new Set(lines.map((l) => l.accountCode)));
    const accounts = await this.accounts
      .find(organizationFilter(context, { code: { $in: codes } }))
      .lean();
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    const missing = codes.filter((c) => !byCode.has(c));
    if (missing.length) throw new UnknownAccountsError(missing);
    return byCode;
  }

  private async assertPeriodOpen(
    context: OrganizationContext,
    date: Date,
    session: any,
  ): Promise<void> {
    const period = await this.periods
      .findOne(
        organizationFilter(context, { periodStart: { $lte: date }, periodEnd: { $gte: date } }),
      )
      .session(session)
      .lean();
    if (period?.locked) throw new LockedPeriodError(period.periodStart, period.periodEnd);
  }

  private async nextJournalNumber(
    context: OrganizationContext,
    date: Date,
    session: any,
  ): Promise<string> {
    const year = date.getUTCFullYear();
    const seq: any = await this.sequences.findOneAndUpdate(
      organizationFilter(context, { year }),
      { $inc: { lastNumber: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true, session },
    ).lean();
    return `JE-${year}-${String(seq.lastNumber).padStart(5, '0')}`;
  }

  private async healOrphanLines(
    context: OrganizationContext,
    existing: any,
    input: PostEntryInput,
  ): Promise<void> {
    const count = await this.lines.countDocuments({ journalEntryId: existing._id });
    if (count > 0) return;

    this.logger.warn(
      `Healing orphan journal header ${existing.journalNumber} (${existing.sourceType}/${existing.sourceId})`,
    );
    const accountByCode = await this.resolveAccounts(context, input.lines);
    await this.lines.insertMany(
      input.lines.map((l) => ({
        organizationId: context.organizationId,
        journalEntryId: existing._id,
        accountId: accountByCode.get(l.accountCode)!._id,
        accountCode: l.accountCode,
        debit: l.debit ?? 0,
        credit: l.credit ?? 0,
        memo: l.memo,
        businessLine: l.businessLine,
        counterparty: l.counterparty,
      })),
    );
  }

  private isDuplicateOn(err: any, field: string): boolean {
    const keyPattern = err?.keyPattern as Record<string, unknown> | undefined;
    if (keyPattern) return Boolean(keyPattern[field]);
    const keyValue = err?.keyValue as Record<string, unknown> | undefined;
    if (keyValue) return Object.prototype.hasOwnProperty.call(keyValue, field);
    return false;
  }
}