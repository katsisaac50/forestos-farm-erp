import * as dotenv from 'dotenv';
dotenv.config({ path: '.env' });

import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../../app.module';
import { PurchaseOrderLine } from '../procurement.schema';

async function run() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const model = app.get<Model<any>>(getModelToken(PurchaseOrderLine.name));

  const result = await model.updateMany(
    { itemType: { $exists: false } },
    { $set: { itemType: 'supplies' } },
  );
  console.log(`Migrated ${result.modifiedCount} PO line(s); ${result.matchedCount} matched.`);
  await app.close();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});