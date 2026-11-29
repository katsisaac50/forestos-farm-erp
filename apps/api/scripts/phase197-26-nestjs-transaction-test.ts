import 'dotenv/config';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

const testDbName = 'forestos_nestjs_txn_smoke_20261127';
const collectionName = 'transaction_probe';

@Module({
  imports: [
    MongooseModule.forRoot(
      process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/forestos',
    ),
  ],
})
class ForestOSConnectionProbeModule {}

async function main(): Promise<void> {
  let app: any;
  let session: any;
  let testDatabaseCreated = false;

  try {
    console.log('Starting isolated NestJS connection context...');

    app = await NestFactory.createApplicationContext(
      ForestOSConnectionProbeModule,
      { logger: ['error', 'warn'] },
    );

    const connection = app.get<Connection>(getConnectionToken());

    if (connection.readyState !== 1) {
      throw new Error(`Mongoose connection is not ready. State: ${connection.readyState}`);
    }

    const client: any = connection.getClient();
    const admin = client.db('admin');

    const hello = await admin.command({ hello: 1 });

    console.log('APPLICATION CONNECTION:');
    console.log(JSON.stringify({
      readyState: connection.readyState,
      database: connection.name,
      host: connection.host,
      replicaSet: hello.setName || null,
      writablePrimary: hello.isWritablePrimary === true,
      topologyType: client.topology?.description?.type || 'unavailable',
    }, null, 2));

    if (hello.setName !== 'rs0' || hello.isWritablePrimary !== true) {
      throw new Error('NestJS connection did not discover rs0 as writable primary.');
    }

    const databaseList = await admin.command({
      listDatabases: 1,
      nameOnly: true,
    });

    if (databaseList.databases.some((item: any) => item.name === testDbName)) {
      throw new Error(
        `Test database ${testDbName} already exists. Refusing to reuse it.`,
      );
    }

    const testDb = client.db(testDbName);
    await testDb.createCollection(collectionName);
    testDatabaseCreated = true;

    const collection = testDb.collection(collectionName);
    session = client.startSession();

    await session.withTransaction(async () => {
      await collection.insertOne({
        marker: 'phase197-26',
        sequence: 1,
        createdAt: new Date(),
      }, { session });

      await collection.insertOne({
        marker: 'phase197-26',
        sequence: 2,
        createdAt: new Date(),
      }, { session });
    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary',
    });

    const count = await collection.countDocuments({
      marker: 'phase197-26',
    });

    console.log('TRANSACTION VERIFICATION:');
    console.log(JSON.stringify({
      committed: true,
      expectedDocuments: 2,
      actualDocuments: count,
    }, null, 2));

    if (count !== 2) {
      throw new Error('NestJS transaction verification failed.');
    }

    const cleanup = await testDb.dropDatabase();

    if (!cleanup) {
      throw new Error('Transaction passed, but isolated database cleanup failed.');
    }

    testDatabaseCreated = false;

    console.log('NESTJS MONGOOSE TRANSACTION TEST PASSED.');
    console.log('Isolated test database cleaned successfully.');
    console.log('No ForestOS production collections were modified.');

  } catch (error: any) {
    console.error('PHASE 197.26 FAILED:', error?.stack || error);
    process.exitCode = 1;

    if (testDatabaseCreated) {
      console.error(
        `Preserved test database for diagnosis: ${testDbName}`,
      );
    }
  } finally {
    if (session) {
      await session.endSession().catch(() => undefined);
    }

    if (app) {
      await app.close().catch((error: any) => {
        console.error('NestJS shutdown warning:', error?.message);
      });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});