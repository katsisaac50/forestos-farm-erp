export class LockedPeriodError extends Error {
  readonly code = 'LOCKED_PERIOD';
  constructor(readonly periodStart: Date, readonly periodEnd: Date) {
    super(
      `Cannot post to locked period ${periodStart.toISOString().slice(0, 10)} – ` +
      `${periodEnd.toISOString().slice(0, 10)}. Reopen the period to post this transaction.`,
    );
    this.name = 'LockedPeriodError';
  }
}

export class DuplicateSourceError extends Error {
  readonly code = 'DUPLICATE_SOURCE';
  constructor(readonly sourceType: string, readonly sourceId: string) {
    super(`Journal entry already posted for ${sourceType}/${sourceId}`);
    this.name = 'DuplicateSourceError';
  }
}

export class JournalNumberCollisionError extends Error {
  readonly code = 'JOURNAL_COLLISION';
  constructor() {
    super('Journal number collision — retry the post');
    this.name = 'JournalNumberCollisionError';
  }
}

export class UnknownAccountsError extends Error {
  readonly code = 'UNKNOWN_ACCOUNTS';
  constructor(readonly codes: string[]) {
    super(`Unknown account codes: ${codes.join(', ')}. Create them in the chart of accounts first.`);
    this.name = 'UnknownAccountsError';
  }
}

export class UnbalancedEntryError extends Error {
  readonly code = 'UNBALANCED';
  constructor(readonly debit: number, readonly credit: number) {
    super(`Journal entry does not balance: debits ${debit} ≠ credits ${credit}`);
    this.name = 'UnbalancedEntryError';
  }
}