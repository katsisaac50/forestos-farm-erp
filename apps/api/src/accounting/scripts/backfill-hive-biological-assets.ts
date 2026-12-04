import * as dotenv from 'dotenv';
dotenv.config({ path: '.env' });

import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppModule } from '../../app.module';
import { Hive } from '../../hives/hive.schema';
import {
  JournalEntry,
  JournalLine,
} from '../accounting.schema';
import { ApiaryGlService } from '../../apiary/apiary-gl.service';
import { OrganizationContext } from '../../organizations/organization-context';

/** Fallback when a hive's fair value is zero (pre-Phase-13 rows). */
const DEFAULT_HONEY_FV_PER_KG = 15000;
/** System actor for backfill entries. */
const BACKFILL_ACTOR = 'backfill:hive-biological-assets';

type Args = { apply: boolean; org: string | null };

function parseArgs(argv: string[]): Args {
  return {
    apply: argv.includes('--apply'),
    org: (() => {
      const i = argv.indexOf('--org');
      return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
    })(),
  };
}

type Counts = {
  scanned: number;
  skippedZeroKg: number;
  alreadyPosted: number;
  wouldPost: number;
  posted: number;
  errors: number;
};

function newCounts(): Counts {
  return {
    scanned: 0,
    skippedZeroKg: 0,
    alreadyPosted: 0,
    wouldPost: 0,
    posted: 0,
    errors: 0,
  };
}

async function run() {
  const args = parseArgs(process.argv);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const hives = app.get<Model<any>>(getModelToken(Hive.name));
  const entries = app.get<Model<any>>(getModelToken(JournalEntry.name));
  const lines = app.get<Model<any>>(getModelToken(JournalLine.name));
  const gl = app.get(ApiaryGlService);

  const orgFilter: any = args.org ? { organizationId: args.org } : {};
  const orgs: string[] = await hives.distinct('organizationId', orgFilter);

  console.log(
    `\nHive biological-asset backfill — ${args.apply ? 'APPLY' : 'DRY-RUN'}` +
    `\n  orgs: ${orgs.length}${args.org ? ` (filtered to ${args.org})` : ''}` +
    `\n  fallback fair value: ${DEFAULT_HONEY_FV_PER_KG} UGX/kg\n`,
  );

  let total: Counts = newCounts();

  for (const organizationId of orgs) {
    const rows: any[] = await hives.find({ organizationId }).lean();

    console.log(
      `\nOrg ${organizationId} — ${rows.length} hive(s)`,
    );

    const context: OrganizationContext = {
      organizationId,
      userId: BACKFILL_ACTOR,
      roles: ['owner'],
    } as any;

    const counts = newCounts();

    for (const hive of rows) {
      counts.scanned++;

      const kg = Number(hive.honeyHarvestedKg ?? 0);
      if (!Number.isFinite(kg) || kg <= 0) {
        counts.skippedZeroKg++;
        continue;
      }

      const fvRaw = Number(hive.fairValuePerKgUgx ?? 0);
      const fv = Number.isFinite(fvRaw) && fvRaw > 0 ? fvRaw : DEFAULT_HONEY_FV_PER_KG;

      // Idempotency check: did we already post :harvest:<cumKg> for this hive?
      const sourceId = `hive:${hive._id}:harvest:${kg}`;
      const existing = await entries
        .findOne({ organizationId, sourceType: 'HoneyHarvest', sourceId })
        .lean();
      if (existing) {
        counts.alreadyPosted++;
        continue;
      }

      const value = Math.round(kg * fv);
      const label =
        `  ${hive.hiveId.padEnd(16)} kg=${String(kg).padStart(8)}` +
        `  fv=${String(fv).padStart(6)}  value=${String(value).padStart(10)} UGX`;

      if (!args.apply) {
        console.log(`${label}    (would post)`);
        counts.wouldPost++;
        continue;
      }

      try {
        await gl.postHarvest(
          context,
          {
            hiveObjectId: String(hive._id),
            hiveId: hive.hiveId,
            honeyHarvestedKg: kg,
            fairValuePerKgUgx: fv,
            purchaseCostUgx: Number(hive.purchaseCostUgx ?? 0),
            biologicalAssetValueUgx: Number(hive.biologicalAssetValueUgx ?? 0),
            createdBy: BACKFILL_ACTOR,
          },
          kg, // delta = full cumulative amount (first-ever post for this hive)
          kg, // cumulativeKgAfter = kg
        );
        console.log(`${label}    posted`);
        counts.posted++;
      } catch (e: any) {
        console.log(`${label}    ERROR: ${e.message}`);
        counts.errors++;
      }
    }

    console.log(
      `  → scanned=${counts.scanned}` +
      ` skippedZeroKg=${counts.skippedZeroKg}` +
      ` alreadyPosted=${counts.alreadyPosted}` +
      ` wouldPost=${counts.wouldPost}` +
      ` posted=${counts.posted}` +
      ` errors=${counts.errors}`,
    );

    (Object.keys(total) as (keyof Counts)[]).forEach((k) => {
      total[k] += counts[k];
    });
  }

  console.log(
    `\nTotal across ${orgs.length} org(s):` +
    `\n  scanned          ${total.scanned}` +
    `\n  skipped (kg=0)   ${total.skippedZeroKg}` +
    `\n  already posted   ${total.alreadyPosted}` +
    `\n  would post       ${total.wouldPost}` +
    `\n  posted           ${total.posted}` +
    `\n  errors           ${total.errors}`,
  );

  // Sanity: lines per new entry.
  if (args.apply && total.posted > 0) {
    const stillOrphans = await entries
      .aggregate([
        { $match: { createdBy: BACKFILL_ACTOR } },
        {
          $lookup: {
            from: 'journallines',
            localField: '_id',
            foreignField: 'journalEntryId',
            as: 'lines',
          },
        },
        { $match: { 'lines.0': { $exists: false } } },
        { $count: 'orphanCount' },
      ])
      .exec();
    const orphanCount = stillOrphans[0]?.orphanCount ?? 0;
    if (orphanCount > 0) {
      console.warn(
        `\nWARNING: ${orphanCount} backfill entry(ies) have zero lines. Inspect: ` +
        `{ createdBy: "${BACKFILL_ACTOR}" }`,
      );
    }
  }

  console.log(
    `\n${args.apply ? 'Backfill complete.' : 'Dry-run only. Re-run with --apply to post.'}`,
  );
  await app.close();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});