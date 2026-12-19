import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model } from 'mongoose';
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

  /**
   * Public compatibility method. Callers that do not own a transaction
   * continue using post(); this method owns and commits its session.
   */
  async post(rawContext: OrganizationContext, input: PostEntryInput): Promise<JournalEntry> {
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        result = await this.postInTransaction(rawContext, input, session);
      });
      return result;
    } catch (e: any) {
      if (e?.code === 11000) {
        if (this.isDuplicateOn(e, 'sourceId')) {
          throw new DuplicateSourceError(input.sourceType, input.sourceId);
        }
        if (this.isDuplicateOn(e, 'journalNumber')) {
          throw new JournalNumberCollisionError();
        }
      }
      throw e;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Transaction-aware method for callers that already own a MongoDB session.
   * It never starts, commits, aborts, or ends the supplied session.
   */
  async postInTransaction(
    rawContext: OrganizationContext,
    input: PostEntryInput,
    session: ClientSession,
  ): Promise<any> {
    const context = requireOrganizationContext(rawContext);
    this.validateInput(input);

    const existing = await this.entries
      .findOne(organizationFilter(context, {
        sourceType: input.sourceType,
        sourceId: input.sourceId,
      }))
      .session(session)
      .lean();

    if (existing) {
      await this.assertExistingEntryMatches(context, existing, input, session);
      return existing;
    }

    const accountByCode = await this.resolveAccounts(context, input.lines, session);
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

    const entry = created[0];

    await this.lines.insertMany(
      input.lines.map((line) => ({
        organizationId: context.organizationId,
        journalEntryId: entry._id,
        accountId: accountByCode.get(line.accountCode)!._id,
        accountCode: line.accountCode,
        debit: line.debit ?? 0,
        credit: line.credit ?? 0,
        memo: line.memo,
        businessLine: line.businessLine,
        counterparty: line.counterparty,
      })),
      { session },
    );

    return entry.toObject();
  }

  /**
   * Checks that an already-existing source has a complete, matching journal.
   * This is intentionally read-only: it does not create or repair journal lines.
   */
  async verifyExistingPost(
    rawContext: OrganizationContext,
    input: PostEntryInput,
    session: ClientSession,
  ): Promise<any> {
    const context = requireOrganizationContext(rawContext);
    this.validateInput(input);

    const existing = await this.entries
      .findOne(organizationFilter(context, {
        sourceType: input.sourceType,
        sourceId: input.sourceId,
      }))
      .session(session)
      .lean();

    if (!existing) {
      throw new BadRequestException(
        `No journal exists for ${input.sourceType}/${input.sourceId}; manual reconciliation is required.`,
      );
    }

    await this.assertExistingEntryMatches(context, existing, input, session);
    return existing;
  }

  async ensurePeriod(
  context: OrganizationContext,
  date: Date,
  session?: ClientSession,
) {
  const ctx = requireOrganizationContext(context);

  const start = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
  );

  const end = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      0,
      23,
      59,
      59,
      999,
    ),
  );

  const period = await this.periods
    .findOneAndUpdate(
      organizationFilter(ctx, {
        periodStart: start,
        periodEnd: end,
      }),
      {
        $setOnInsert: organizationDocument(ctx, {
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
    )
    .lean();

  if (!period) {
    throw new BadRequestException(
      'Unable to resolve the accounting period for this journal date.',
    );
  }

  return period;
}

  private validateInput(input: PostEntryInput): void {
    if (!input || !(input.date instanceof Date) || Number.isNaN(input.date.getTime())) {
      throw new BadRequestException('A valid journal date is required');
    }
    if (!input.sourceType?.trim() || !input.sourceId?.trim()) {
      throw new BadRequestException('Journal sourceType and sourceId are required');
    }
    if (!input.description?.trim()) {
      throw new BadRequestException('Journal description is required');
    }
    this.validateLines(input.lines);
  }

  private validateLines(lines: JournalLineInput[]): void {
    if (!lines || lines.length < 2) {
      throw new BadRequestException('Journal entry must have at least 2 lines');
    }

    let debit = 0;
    let credit = 0;

    for (const line of lines) {
      const d = line.debit ?? 0;
      const c = line.credit ?? 0;

      if (!line.accountCode?.trim()) {
        throw new BadRequestException('Every journal line requires an accountCode');
      }
      if (!Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0) {
        throw new BadRequestException('Debit and credit amounts must be finite and non-negative');
      }
      if (d > 0 && c > 0) {
        throw new BadRequestException('A line must have either debit or credit, not both');
      }
      if (d === 0 && c === 0) {
        throw new BadRequestException('A journal line cannot have both debit and credit equal to zero');
      }

      debit += d;
      credit += c;
    }

    if (Math.abs(debit - credit) > 0.005) {
      throw new UnbalancedEntryError(debit, credit);
    }
  }

  private async resolveAccounts(
    context: OrganizationContext,
    lines: JournalLineInput[],
    session: ClientSession,
  ): Promise<Map<string, any>> {
    const codes = Array.from(new Set(lines.map((line) => line.accountCode)));
    const accounts = await this.accounts
      .find(organizationFilter(context, { code: { $in: codes } }))
      .session(session)
      .lean();

    const byCode = new Map(accounts.map((account) => [account.code, account]));
    const missing = codes.filter((code) => !byCode.has(code));

    if (missing.length) throw new UnknownAccountsError(missing);
    return byCode;
  }

  private async assertPeriodOpen(
  context: OrganizationContext,
  date: Date,
  session: ClientSession,
): Promise<void> {
  const period = await this.ensurePeriod(context, date, session);

  const result = await this.periods.updateOne(
    organizationFilter(context, {
      _id: period._id,
      locked: { $ne: true },
      status: { $in: ['open', null] },
    }),
    {
      $currentDate: {
        updatedAt: true,
      },
    },
    { session },
  );

  if (result.matchedCount !== 1) {
    throw new LockedPeriodError(
      period.periodStart,
      period.periodEnd,
    );
  }
}

  private async nextJournalNumber(
    context: OrganizationContext,
    date: Date,
    session: ClientSession,
  ): Promise<string> {
    const year = date.getUTCFullYear();
    const sequence: any = await this.sequences
      .findOneAndUpdate(
        organizationFilter(context, { year }),
        { $inc: { lastNumber: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true, session },
      )
      .lean();

    return `JE-${year}-${String(sequence.lastNumber).padStart(5, '0')}`;
  }

  private async assertExistingEntryMatches(
  context: OrganizationContext,
  existing: any,
  input: PostEntryInput,
  session: ClientSession,
): Promise<void> {
  // Identity invariants — a retry must match these exactly.
  if (
    existing.organizationId !== context.organizationId ||
    existing.sourceType !== input.sourceType ||
    existing.sourceId !== input.sourceId ||
    existing.posted !== true
  ) {
    throw new BadRequestException(
      `Existing journal ${existing.journalNumber} conflicts with the requested source identity.`,
    );
  }

  const existingLines = await this.lines
    .find({ journalEntryId: existing._id })
    .session(session)
    .lean();

  // Orphan header (no lines) is a data anomaly that requires reconciliation.
  if (existingLines.length === 0) {
    throw new BadRequestException(
      `Existing journal ${existing.journalNumber} for ${input.sourceType}/${input.sourceId} ` +
      `has no lines; manual reconciliation is required.`,
    );
  }

  // Financial substance: totals must agree. Date / description / memo drift
  // is presentation and must not block legitimate retries.
  const sum = (rows: any[], f: 'debit' | 'credit') =>
    rows.reduce((s, r) => s + Number(r[f] ?? 0), 0);

  const existingDebit = sum(existingLines, 'debit');
  const existingCredit = sum(existingLines, 'credit');
  const requestedDebit = input.lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const requestedCredit = input.lines.reduce((s, l) => s + (l.credit ?? 0), 0);

  if (
    Math.abs(existingDebit - requestedDebit) > 0.005 ||
    Math.abs(existingCredit - requestedCredit) > 0.005
  ) {
    throw new BadRequestException(
      `Existing journal ${existing.journalNumber} for ${input.sourceType}/${input.sourceId} ` +
      `already posts Dr ${existingDebit} / Cr ${existingCredit}, ` +
      `but the retry requests Dr ${requestedDebit} / Cr ${requestedCredit}. ` +
      `Use a distinct sourceId if the amounts legitimately changed.`,
    );
  }
}

  private isDuplicateOn(err: any, field: string): boolean {
    const keyPattern = err?.keyPattern as Record<string, unknown> | undefined;
    if (keyPattern) return Boolean(keyPattern[field]);

    const keyValue = err?.keyValue as Record<string, unknown> | undefined;
    if (keyValue) return Object.prototype.hasOwnProperty.call(keyValue, field);

    return false;
  }
}
