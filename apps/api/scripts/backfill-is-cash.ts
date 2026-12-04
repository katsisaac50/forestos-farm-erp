// scripts/backfill-is-cash.ts
import * as dotenv from 'dotenv';
dotenv.config({ path: '.env' });
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { ChartOfAccount } from '../src/accounting/accounting.schema';

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const m = app.get<Model<any>>(getModelToken(ChartOfAccount.name));
  const r = await m.updateMany(
    { code: { $in: ['1000', '1010', '1020'] }, isCash: { $ne: true } },
    { $set: { isCash: true } },
  );
  console.log(`Backfilled isCash on ${r.modifiedCount} account(s).`);
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });