import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection } from 'mongoose';

/**
 * Runs a business operation inside a single MongoDB transaction.
 *
 * NetSuite-style contract:
 *   - Either every write inside `work()` commits, or none do.
 *   - Nested writes (e.g. hive create + GL acquisition + GL harvest) share
 *     the same session, so a downstream failure rolls back the upstream write.
 *
 * Callers must NEVER start their own session when already inside `run()`.
 * If you need a session, pass it down — never open a new one.
 */
@Injectable()
export class UnitOfWork {
  constructor(@InjectConnection() private readonly conn: Connection) {}

  async run<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.conn.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }
}