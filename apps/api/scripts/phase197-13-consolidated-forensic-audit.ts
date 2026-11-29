import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const connection: any = app.get('DatabaseConnection');
    const db = connection.db;

    console.log('\n========== DATABASE AND TRANSACTION CAPABILITY ==========');

    const hello = await db.admin().command({ hello: 1 });
    console.log(JSON.stringify({
      database: db.databaseName,
      serverVersion: (await db.admin().command({ buildInfo: 1 })).version,
      replicaSet: hello.setName || null,
      mongos: Boolean(hello.msg === 'isdbgrid'),
      logicalSessionTimeoutMinutes: hello.logicalSessionTimeoutMinutes ?? null,
      transactionCapability:
        Boolean(hello.setName || hello.msg === 'isdbgrid') &&
        hello.logicalSessionTimeoutMinutes != null,
    }, null, 2));

    function getModel(name: string): Model<any> | null {
      try {
        return app.get(getModelToken(name), { strict: false }) as Model<any>;
      } catch {
        console.log(`MODEL NOT REGISTERED: ${name}`);
        return null;
      }
    }

    const entryModel = getModel('JournalEntry');
    const lineModel = getModel('JournalLine');
    const movementModel = getModel('StockMovement');
    const itemModel = getModel('StockItem');

    console.log('\n========== COLLECTIONS AND INDEXES ==========');

    for (const model of [entryModel, lineModel, movementModel, itemModel]) {
      if (!model) continue;
      const collection = model.collection;
      console.log(`\nMODEL: ${model.modelName}`);
      console.log(`COLLECTION: ${collection.collectionName}`);
      try {
        console.log(JSON.stringify(await collection.indexes(), null, 2));
      } catch (error: any) {
        console.log(`INDEX INSPECTION ERROR: ${error.message}`);
      }
      console.log('SCHEMA PATHS:', Object.keys(model.schema.paths).join(', '));
    }

    if (!entryModel || !lineModel) {
      throw new Error('JournalEntry or JournalLine model unavailable.');
    }

    console.log('\n========== ORPHAN JOURNAL LINE RECHECK ==========');

    const entries = await entryModel.find({}).lean();
    const lines = await lineModel.find({}).lean();
    const entryIds = new Set(entries.map((entry: any) => String(entry._id)));
    const orphanLines = lines.filter(
      (line: any) => !entryIds.has(String(line.journalEntryId)),
    );

    const orphanGroups = new Map<string, any[]>();
    for (const line of orphanLines) {
      const parentId = String(line.journalEntryId);
      if (!orphanGroups.has(parentId)) orphanGroups.set(parentId, []);
      orphanGroups.get(parentId)!.push(line);
    }

    console.log(JSON.stringify({
      journalEntryCount: entries.length,
      journalLineCount: lines.length,
      orphanLineCount: orphanLines.length,
      missingParentCount: orphanGroups.size,
      orphanGroups: [...orphanGroups.entries()].map(([parentId, group]) => ({
        parentId,
        lineCount: group.length,
        lines: group.map((line: any) => ({
          id: String(line._id),
          organizationId: line.organizationId,
          accountCode: line.accountCode,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo,
          createdAt: line.createdAt,
          updatedAt: line.updatedAt,
        })),
        debitTotal: group.reduce((sum, line) => sum + Number(line.debit || 0), 0),
        creditTotal: group.reduce((sum, line) => sum + Number(line.credit || 0), 0),
      })),
    }, null, 2));

    console.log('\n========== DIESEL STOCK ITEM AND MOVEMENT LINKAGE ==========');

    if (itemModel) {
      const dieselItems = await itemModel.find({
        $or: [
          { itemName: /diesel/i },
          { name: /diesel/i },
          { itemCode: /diesel/i },
          { description: /diesel/i },
        ],
      }).lean();

      console.log('DIESEL ITEMS:');
      console.log(JSON.stringify(dieselItems, null, 2));

      if (movementModel) {
        const start = new Date('2026-11-23T00:00:00.000Z');
        const end = new Date('2026-11-25T23:59:59.999Z');

        const dieselIds = dieselItems.map((item: any) => item._id);
        const movementQuery: any = {
          createdAt: { $gte: start, $lte: end },
        };

        if (dieselIds.length) {
          movementQuery.$or = [
            { itemId: { $in: dieselIds } },
            { reason: /diesel/i },
            { referenceCode: /diesel/i },
          ];
        }

        const movements = await movementModel.find(movementQuery).lean();
        console.log('MOVEMENTS IN FORENSIC WINDOW:');
        console.log(JSON.stringify(movements, null, 2));
      }
    }

    console.log('\n========== JOURNAL SOURCE RECORDS IN FORENSIC WINDOW ==========');

    const journalWindow = await entryModel.find({
      createdAt: {
        $gte: new Date('2026-11-23T00:00:00.000Z'),
        $lte: new Date('2026-11-25T23:59:59.999Z'),
      },
    }).lean();

    console.log(JSON.stringify(journalWindow.map((entry: any) => ({
      id: String(entry._id),
      organizationId: entry.organizationId,
      journalNumber: entry.journalNumber,
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
      description: entry.description,
      posted: entry.posted,
      createdAt: entry.createdAt,
    })), null, 2));

    console.log('\n========== READ-ONLY AUDIT COMPLETE ==========');
    console.log('No database writes or repairs were performed.');
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error('\nPHASE 197.13 FAILED:', error);
  process.exitCode = 1;
});
