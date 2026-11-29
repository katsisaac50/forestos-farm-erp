import 'dotenv/config';

import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';




import * as fs from 'fs';
import * as path from 'path';

const report: string[] = [];
const add = (value: string) => {
  report.push(value);
  console.log(value);
};

function walk(dir: string, output: string[] = []): string[] {
  if (!fs.existsSync(dir)) return output;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', 'coverage'].includes(item.name)) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, output);
    else output.push(full);
  }
  return output;
}

async function run(): Promise<void> {
  const started = new Date();
  const reportPath = path.join(
    process.cwd(),
    'reports',
    `phase197-7-accounting-integrity-${started.toISOString().replace(/[:.]/g, '-')}.txt`,
  );

  let app: any;
  let criticalFailures = 0;
  let warnings = 0;

  try {
    add('PHASE 197.7 — READ-ONLY ACCOUNTING INTEGRITY AUDIT');
    add(`Started: ${started.toISOString()}`);
    add(`Working directory: ${process.cwd()}`);
    add('Database writes: NONE');
    add('Account seeding: NONE');
    add('Journal posting: NONE');
    add('Journal updates/deletes: NONE');
    add('');

    app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error', 'warn'],
    });

    const getModel = (name: string): Model<any> =>
      app.get(getModelToken(name), { strict: false }) as Model<any>;

    const organizationModel = getModel('Organization');
    const accountModel = getModel('ChartOfAccount');
    const entryModel = getModel('JournalEntry');
    const lineModel = getModel('JournalLine');

    const [organizations, accounts, entries, lines] = await Promise.all([
      organizationModel.find({}).lean().exec(),
      accountModel.find({}).lean().exec(),
      entryModel.find({}).lean().exec(),
      lineModel.find({}).lean().exec(),
    ]);

    add('========== DATABASE INVENTORY ==========');
    add(`Organizations: ${organizations.length}`);
    add(`Chart-of-account records: ${accounts.length}`);
    add(`Journal entries: ${entries.length}`);
    add(`Journal lines: ${lines.length}`);
    add('');

    const organizationIds = new Set(
      organizations.map((o: any) => String(o._id)),
    );

    const accountByOrgCode = new Map<string, any>();
    const accountByOrgId = new Map<string, any>();

    for (const account of accounts) {
      const org = String(account.organizationId);
      const code = String(account.code);
      accountByOrgCode.set(`${org}|${code}`, account);
      accountByOrgId.set(`${org}|${String(account._id)}`, account);

      if (!organizationIds.has(org)) {
        criticalFailures++;
        add(`FAIL: Account ${code} belongs to unknown organization ${org}`);
      }
    }

    const entriesById = new Map<string, any>();
    const linesByEntry = new Map<string, any[]>();

    for (const entry of entries) {
      entriesById.set(String(entry._id), entry);
    }

    for (const line of lines) {
      const entryId = String(line.journalEntryId);
      const existing = linesByEntry.get(entryId) || [];
      existing.push(line);
      linesByEntry.set(entryId, existing);
    }

    add('========== JOURNAL ENTRY VALIDATION ==========');

    let unbalanced = 0;
    let insufficientLines = 0;
    let invalidAmounts = 0;
    let crossTenantLines = 0;
    let missingAccounts = 0;
    let accountIdMismatches = 0;
    let missingPostingMetadata = 0;
    let postedVoided = 0;

    const tolerance = 0.000001;

    for (const entry of entries) {
      const entryId = String(entry._id);
      const orgId = String(entry.organizationId);
      const entryLines = linesByEntry.get(entryId) || [];

      if (!organizationIds.has(orgId)) {
        criticalFailures++;
        add(`FAIL: Journal ${entry.journalNumber || entryId} has unknown organization ${orgId}`);
      }

      if (entryLines.length < 2) {
        insufficientLines++;
        criticalFailures++;
        add(`FAIL: Journal ${entry.journalNumber || entryId} has only ${entryLines.length} line(s)`);
      }

      let debitTotal = 0;
      let creditTotal = 0;

      for (const line of entryLines) {
        const lineOrg = String(line.organizationId);
        const debit = Number(line.debit ?? 0);
        const credit = Number(line.credit ?? 0);

        debitTotal += debit;
        creditTotal += credit;

        if (lineOrg !== orgId) {
          crossTenantLines++;
          criticalFailures++;
          add(`FAIL: Cross-organization line on journal ${entry.journalNumber || entryId}`);
        }

        if (
          !Number.isFinite(debit) ||
          !Number.isFinite(credit) ||
          debit < 0 ||
          credit < 0 ||
          ((debit > tolerance) === (credit > tolerance))
        ) {
          invalidAmounts++;
          criticalFailures++;
          add(`FAIL: Invalid debit/credit values on journal ${entry.journalNumber || entryId}`);
        }

        const code = String(line.accountCode ?? '');
        const account = accountByOrgCode.get(`${orgId}|${code}`);

        if (!account) {
          missingAccounts++;
          criticalFailures++;
          add(`FAIL: Journal ${entry.journalNumber || entryId} references missing account ${code}`);
        } else if (
          line.accountId &&
          String(line.accountId) !== String(account._id)
        ) {
          accountIdMismatches++;
          criticalFailures++;
          add(`FAIL: Account ID/code mismatch on journal ${entry.journalNumber || entryId}, code ${code}`);
        }
      }

      if (Math.abs(debitTotal - creditTotal) > tolerance) {
        unbalanced++;
        criticalFailures++;
        add(
          `FAIL: Unbalanced journal ${entry.journalNumber || entryId} — debit=${debitTotal}, credit=${creditTotal}`,
        );
      }

      if (entry.posted === true && (!entry.postedAt || !entry.postedBy)) {
        missingPostingMetadata++;
        warnings++;
        add(`WARNING: Posted journal ${entry.journalNumber || entryId} lacks postedAt or postedBy`);
      }

      if (entry.posted === true && entry.voided === true) {
        postedVoided++;
        warnings++;
        add(`WARNING: Journal ${entry.journalNumber || entryId} is both posted and voided; inspect reversal/void policy`);
      }
    }

    add('');
    add('========== ORPHAN JOURNAL LINE CHECK ==========');

    let orphanLines = 0;

    for (const line of lines) {
      const entryId = String(line.journalEntryId);
      if (!entriesById.has(entryId)) {
        orphanLines++;
        criticalFailures++;
        add(`FAIL: Orphan journal line ${String(line._id)} references missing entry ${entryId}`);
      }
    }

    add('');
    add('');
    add('========== RAW COLLECTION FORENSIC CHECK ==========');
    add(`JournalEntry collection: ${entryModel.collection.name}`);
    add(`JournalLine collection: ${lineModel.collection.name}`);

    const orphanLineDocuments = lines.filter(
      (line: any) => !entriesById.has(String(line.journalEntryId)),
    );

    const orphanEntryIds = [
      ...new Map(
        orphanLineDocuments.map((line: any) => [
          String(line.journalEntryId),
          line.journalEntryId,
        ]),
      ).values(),
    ];

    add(`Distinct missing parent IDs: ${orphanEntryIds.length}`);

    const rawParents = orphanEntryIds.length
      ? await entryModel.collection
          .find({ _id: { $in: orphanEntryIds } })
          .toArray()
      : [];

    const rawParentIds = new Set(rawParents.map((doc: any) => String(doc._id)));

    add(`Parents found by raw MongoDB query: ${rawParents.length}`);
    add(`Parents absent from raw MongoDB query: ${orphanEntryIds.length - rawParents.length}`);

    for (const id of orphanEntryIds) {
      const idText = String(id);
      const rawParent = rawParents.find(
        (doc: any) => String(doc._id) === idText,
      );

      add('');
      add(`MISSING PARENT ID: ${idText}`);

      if (rawParent) {
        add('RAW RESULT: Parent exists in MongoDB but was not returned by Mongoose find().');
        add(`Raw parent fields: ${JSON.stringify(rawParent)}`);
      } else {
        add('RAW RESULT: Parent not found in the underlying MongoDB collection.');
      }

      const relatedLines = orphanLineDocuments.filter(
        (line: any) => String(line.journalEntryId) === idText,
      );

      add(`Related line count: ${relatedLines.length}`);

      for (const line of relatedLines) {
        add(`Line ID: ${String(line._id)}`);
        add(`Organization: ${String(line.organizationId)}`);
        add(`Account code: ${String(line.accountCode)}`);
        add(`Account ID: ${String(line.accountId)}`);
        add(`Debit: ${String(line.debit)}`);
        add(`Credit: ${String(line.credit)}`);
        add(`Memo: ${String(line.memo ?? '')}`);
        add(`Created at: ${String(line.createdAt ?? 'not recorded')}`);
        add(`Updated at: ${String(line.updatedAt ?? 'not recorded')}`);
      }
    }

    add('');
    add('========== RAW COLLECTION COUNTS ==========');

    const rawEntryCount = await entryModel.collection.countDocuments({});
    const rawLineCount = await lineModel.collection.countDocuments({});

    add(`Raw journal-entry count: ${rawEntryCount}`);
    add(`Mongoose journal-entry count: ${entries.length}`);
    add(`Raw journal-line count: ${rawLineCount}`);
    add(`Mongoose journal-line count: ${lines.length}`);

    add('');
    add('========== END RAW FORENSIC CHECK ==========');
    add('');
    add('========== DUPLICATE JOURNAL IDENTITY CHECK ==========');

    const journalNumbers = new Map<string, number>();
    const sourceIdentities = new Map<string, number>();

    for (const entry of entries) {
      const orgId = String(entry.organizationId);
      const numberKey = `${orgId}|${String(entry.journalNumber)}`;
      journalNumbers.set(numberKey, (journalNumbers.get(numberKey) || 0) + 1);

      if (entry.sourceType != null && entry.sourceId != null) {
        const sourceKey = `${orgId}|${String(entry.sourceType)}|${String(entry.sourceId)}`;
        sourceIdentities.set(sourceKey, (sourceIdentities.get(sourceKey) || 0) + 1);
      }
    }

    const duplicateNumbers = [...journalNumbers.entries()].filter(([, count]) => count > 1);
    const duplicateSources = [...sourceIdentities.entries()].filter(([, count]) => count > 1);

    if (duplicateNumbers.length) {
      criticalFailures += duplicateNumbers.length;
      for (const [key] of duplicateNumbers) add(`FAIL: Duplicate journal number: ${key}`);
    }

    if (duplicateSources.length) {
      warnings += duplicateSources.length;
      for (const [key] of duplicateSources) add(`WARNING: Duplicate source identity: ${key}`);
    }

    add('');
    add('========== SUMMARY OF DATABASE CHECKS ==========');
    add(`Unbalanced journals: ${unbalanced}`);
    add(`Journals with fewer than two lines: ${insufficientLines}`);
    add(`Invalid debit/credit lines: ${invalidAmounts}`);
    add(`Cross-organization journal lines: ${crossTenantLines}`);
    add(`Missing account references: ${missingAccounts}`);
    add(`Account ID/code mismatches: ${accountIdMismatches}`);
    add(`Orphan journal lines: ${orphanLines}`);
    add(`Posted journals missing posting metadata: ${missingPostingMetadata}`);
    add(`Posted and voided journals: ${postedVoided}`);
    add(`Duplicate journal numbers: ${duplicateNumbers.length}`);
    add(`Duplicate source identities: ${duplicateSources.length}`);
    add('');

    add('========== BIOLOGICAL ASSET ACCOUNT CHECK ==========');

    const targetCodes = ['1300', '1310', '4030', '6320'];

    for (const org of organizations) {
      const orgId = String(org._id);
      add(`Organization: ${org.name || org.slug || orgId} (${orgId})`);

      for (const code of targetCodes) {
        const account = accountByOrgCode.get(`${orgId}|${code}`);
        if (!account) {
          warnings++;
          add(`WARNING: ${code} is missing for this organization`);
        } else {
          add(
            `FOUND: ${code} | ${account.name} | ${account.type} | ${account.normalSide} | active=${account.active}`,
          );
        }
      }
    }

    add('');
    add('========== SOURCE CODE AND TEST DISCOVERY ==========');

    const sourceFiles = walk(path.join(process.cwd(), 'src'));
    const scriptFiles = walk(path.join(process.cwd(), 'scripts'));
    const testFiles = walk(process.cwd()).filter((file) =>
      /\.(spec|test)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file),
    );

    add(`Source files: ${sourceFiles.length}`);
    add(`Script files: ${scriptFiles.length}`);
    add(`Test files discovered: ${testFiles.length}`);

    const packageJson = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'),
    );

    add('Package scripts:');
    for (const [name, command] of Object.entries(packageJson.scripts || {})) {
      add(`  ${name}: ${String(command)}`);
    }

    if (testFiles.length) {
      add('Discovered test files:');
      for (const file of testFiles) add(`  ${path.relative(process.cwd(), file)}`);
    }

    const relevantFiles = [
      ...sourceFiles,
      ...scriptFiles,
    ].filter((file) =>
      /biological-assets|accounting|finance-gl-adapter/i.test(file),
    );

    const patterns = [
      /postCapitalization/g,
      /postRevaluation/g,
      /this\.gl\[['"]posting['"]\]/g,
      /\.post\s*\(/g,
      /postBiologicalAsset/g,
    ];

    add('');
    add('Relevant posting implementation references:');

    for (const file of relevantFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches: string[] = [];

      for (const pattern of patterns) {
        pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(content)) !== null) {
          const lineNumber = content.slice(0, match.index).split('\n').length;
          matches.push(`line ${lineNumber}: ${match[0]}`);
        }
      }

      if (matches.length) {
        add(`FILE: ${path.relative(process.cwd(), file)}`);
        for (const match of matches) add(`  ${match}`);
      }
    }

    add('');
    add('========== AUDIT RESULT ==========');
    add(`Critical failures: ${criticalFailures}`);
    add(`Warnings: ${warnings}`);
    add(`Completed: ${new Date().toISOString()}`);

    if (criticalFailures > 0) {
      add('RESULT: FAILED — integrity exceptions require investigation.');
    } else if (warnings > 0) {
      add('RESULT: PASSED WITH WARNINGS — review warnings before production use.');
    } else {
      add('RESULT: DATABASE CHECKS PASSED.');
    }

    fs.writeFileSync(reportPath, report.join('\n'), 'utf8');
    console.log(`\nREPORT SAVED: ${reportPath}`);

    if (criticalFailures > 0) process.exitCode = 2;
  } finally {
    if (app) await app.close();
  }
}

run().catch((error: unknown) => {
  console.error('PHASE 197.7 AUDIT ERROR:', error);
  process.exitCode = 1;
});


