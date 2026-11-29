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
  const rows = await m
    .find({ code: { $in: ['1010', '1210', '1310', '2010', '6100'] } })
    .select('organizationId code name type normalSide active isSystem')
    .lean();
  console.table(
    rows.map((r: any) => ({
      org: String(r.organizationId).slice(0, 8) + '…',
      code: r.code,
      name: r.name,
      type: r.type,
      normalSide: r.normalSide,
      active: r.active,
      system: r.isSystem,
    })),
  );
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });