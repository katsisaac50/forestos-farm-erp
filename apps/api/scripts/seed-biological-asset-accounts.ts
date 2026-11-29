import * as dotenv from 'dotenv';
dotenv.config({ path: '.env' });
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { ChartOfAccount } from '../src/accounting/accounting.schema';

/**
 * Backfill one-off: ensures every existing org has the apiary-specific
 * accounts added since default-chart.ts grew. Safe to re-run — all codes
 * are unique per org by index.
 */
const NEW_ACCOUNTS = [
  { code: '6120', name: 'Biological Asset Loss', type: 'expense', normalSide: 'debit' },
  // Add 6100/1210/1310/2000/1000 here ONLY if you suspect some org was
  // bootstrapped before those existed. Idempotent, so harmless either way.
] as const;

async function run() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const model = app.get<Model<any>>(getModelToken(ChartOfAccount.name));
  const orgs: string[] = await model.distinct('organizationId');
  console.log(`Seeding ${NEW_ACCOUNTS.length} account(s) for ${orgs.length} org(s).`);

  let added = 0, skipped = 0;
  for (const organizationId of orgs) {
    for (const acc of NEW_ACCOUNTS) {
      const exists = await model.findOne({ organizationId, code: acc.code });
      if (exists) { skipped++; continue; }
      await model.create({ ...acc, organizationId, active: true, isSystem: true });
      added++;
      console.log(`  + ${acc.code} ${acc.name}  (org ${organizationId})`);
    }
  }
  console.log(`Done. added=${added} skipped=${skipped}`);
  await app.close();
}

run().catch((e) => { console.error(e); process.exit(1); });