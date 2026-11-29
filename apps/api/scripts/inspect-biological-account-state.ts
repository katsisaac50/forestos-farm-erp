import 'dotenv/config';

import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import { Organization } from '../src/organizations/organization.schema';
import { ChartOfAccount } from '../src/accounting/accounting.schema';

const TARGET_CODES = ['1300', '1310', '4030', '6320'];

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const organizations = app.get<Model<Organization>>(
      getModelToken(Organization.name),
    );

    const accounts = app.get<Model<ChartOfAccount>>(
      getModelToken(ChartOfAccount.name),
    );

    const orgs = await organizations.find(
      {},
      { _id: 1, slug: 1, name: 1, status: 1 },
    ).lean();

    console.log('\n========== ORGANIZATION INVENTORY ==========');
    console.log(`Organizations found: ${orgs.length}`);

    for (const org of orgs) {
      const organizationId = String(org._id);

      const accountCount = await accounts.countDocuments({
        organizationId,
      });

      console.log(
        `ORG | ${organizationId} | ${org.slug} | ${org.name} | status=${org.status} | accounts=${accountCount}`,
      );

      const matchingAccounts = await accounts.find(
        {
          organizationId,
          code: { $in: TARGET_CODES },
        },
        {
          _id: 1,
          code: 1,
          name: 1,
          type: 1,
          normalSide: 1,
          active: 1,
          isSystem: 1,
        },
      ).lean();

      for (const account of matchingAccounts) {
        console.log(
          `  ACCOUNT | ${account.code} | ${account.name} | ${account.type} | ${account.normalSide} | active=${account.active} | system=${account.isSystem}`,
        );
      }

      const foundCodes = new Set(matchingAccounts.map(a => a.code));

      for (const code of TARGET_CODES) {
        if (!foundCodes.has(code)) {
          console.log(`  MISSING | ${code}`);
        }
      }
    }

    console.log('\n========== GLOBAL ACCOUNT COUNTS ==========');

    const totalAccounts = await accounts.countDocuments({});
    console.log(`Total chart-of-account records: ${totalAccounts}`);

    for (const code of TARGET_CODES) {
      const count = await accounts.countDocuments({ code });
      console.log(`${code}: ${count} record(s)`);
    }

    console.log('\nREAD-ONLY AUDIT COMPLETE. No records were modified.');
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error('DATABASE AUDIT FAILED:', error);
  process.exitCode = 1;
});
