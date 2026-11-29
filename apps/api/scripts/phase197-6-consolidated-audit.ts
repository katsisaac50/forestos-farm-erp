import 'dotenv/config';

import * as fs from 'fs';
import * as path from 'path';

import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { AppModule } from '../src/app.module';
import { Organization } from '../src/organizations/organization.schema';
import {
  ChartOfAccount,
  JournalEntry,
  JournalLine,
} from '../src/accounting/accounting.schema';

const ROOT = process.cwd();
const TARGET_CODES = ['1300', '1310', '4030', '6320'];

const report: string[] = [];

function section(title: string): void {
  report.push('');
  report.push('='.repeat(78));
  report.push(title);
  report.push('='.repeat(78));
}

function write(value: unknown = ''): void {
  report.push(String(value));
}

function walkFiles(directory: string): string[] {
  if (!fs.existsSync(directory)) return [];

  const results: string[] = [];

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.git' ||
      entry.name === 'coverage'
    ) {
      continue;
    }

    const fullPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (/\.(ts|tsx|js)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }

  return results;
}

function relative(file: string): string {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function schemaFields(model: Model<any>): string[] {
  return Object.keys(model.schema.paths);
}

function safeJson(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, item) => {
      if (item && typeof item === 'object' && item._bsontype === 'ObjectId') {
        return String(item);
      }
      if (item instanceof Date) return item.toISOString();
      return item;
    },
    2,
  );
}

async function main(): Promise<void> {
  const started = new Date();

  write('FORESTOS — PHASE 197.6 CONSOLIDATED ACCOUNTING AUDIT');
  write(`Generated: ${started.toISOString()}`);
  write(`Working directory: ${ROOT}`);
  write('Mode: READ-ONLY — no intentional database or source-code writes');
  write(`Target account codes: ${TARGET_CODES.join(', ')}`);

  // ---------------------------------------------------------
  // 1. SOURCE-CODE AND TEST EVIDENCE
  // ---------------------------------------------------------

  section('1. SOURCE-CODE AND TEST EVIDENCE');

  const directories = [
    path.join(ROOT, 'src'),
    path.join(ROOT, 'test'),
    path.join(ROOT, 'scripts'),
  ];

  const files = directories.flatMap(walkFiles);
  const uniqueFiles = [...new Set(files)];

  write(`Files scanned: ${uniqueFiles.length}`);

  const searchPattern =
    /\b(1300|1310|4030|6320)\b|Biological Asset|biological asset|revaluation|journal|posting|postJournal/gi;

  const sourceHits: string[] = [];
  const relevantFiles: string[] = [];
  const testFiles: string[] = [];

  for (const file of uniqueFiles) {
    let content: string;

    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    let fileHasHit = false;

    const isTest =
      /\.(spec|test)\.(ts|tsx|js)$/.test(file) ||
      /(^|[/\\])(test|tests|__tests__)([/\\]|$)/i.test(file);

    for (let index = 0; index < lines.length; index++) {
      if (!searchPattern.test(lines[index])) continue;

      searchPattern.lastIndex = 0;
      fileHasHit = true;

      if (sourceHits.length < 350) {
        sourceHits.push(
          `${relative(file)}:${index + 1}: ${lines[index].trim().slice(0, 240)}`,
        );
      }
    }

    searchPattern.lastIndex = 0;

    if (fileHasHit) {
      relevantFiles.push(relative(file));
      if (isTest) testFiles.push(relative(file));
    }
  }

  write(`Files containing relevant references: ${relevantFiles.length}`);
  write(`Relevant test files found: ${testFiles.length}`);
  write(`Matching source lines recorded (maximum 350): ${sourceHits.length}`);

  write('\n--- Relevant files ---');
  for (const file of relevantFiles) write(`FILE | ${file}`);

  write('\n--- Relevant test files ---');
  if (testFiles.length === 0) write('No matching test files found.');
  for (const file of testFiles) write(`TEST | ${file}`);

  write('\n--- Source evidence ---');
  for (const hit of sourceHits) write(hit);

  // ---------------------------------------------------------
  // 2. ACCOUNTING SCHEMA AND MODEL REGISTRATION
  // ---------------------------------------------------------

  section('2. ACCOUNTING MODEL AND SCHEMA INSPECTION');

  let app: any;

  try {
    app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error', 'warn'],
    });

    write('Nest application context: CREATED');

    const getModel = (name: string): Model<any> | null => {
      try {
        return app.get(getModelToken(name), { strict: false }) as Model<any>;
      } catch (error) {
        write(`MODEL UNAVAILABLE | ${name} | ${String(error)}`);
        return null;
      }
    };

    const organizationModel = getModel(Organization.name);
    const accountModel = getModel(ChartOfAccount.name);
    const journalEntryModel = getModel(JournalEntry.name);
    const journalLineModel = getModel(JournalLine.name);

    const models = [
      ['Organization', organizationModel],
      ['ChartOfAccount', accountModel],
      ['JournalEntry', journalEntryModel],
      ['JournalLine', journalLineModel],
    ] as const;

    for (const [name, model] of models) {
      if (!model) {
        write(`MODEL | ${name} | NOT AVAILABLE`);
        continue;
      }

      write(`MODEL | ${name} | AVAILABLE`);
      write(`SCHEMA FIELDS | ${name} | ${schemaFields(model).join(', ')}`);
    }

    // -------------------------------------------------------
    // 3. ORGANIZATION AND CHART OF ACCOUNTS
    // -------------------------------------------------------

    section('3. ORGANIZATION AND CHART OF ACCOUNTS');

    if (!organizationModel || !accountModel) {
      write('Unable to complete organization/account database inspection.');
    } else {
      const orgs = await organizationModel.find(
        {},
        { _id: 1, slug: 1, name: 1, status: 1 },
      ).lean();

      write(`Organizations found: ${orgs.length}`);

      for (const org of orgs) {
        const organizationId = String(org._id);

        write('');
        write(
          `ORGANIZATION | ${organizationId} | ${org.slug} | ${org.name} | status=${org.status}`,
        );

        const accountCount = await accountModel.countDocuments({
          organizationId,
        });

        write(`Total accounts: ${accountCount}`);

        const accounts = await accountModel.find(
          {
            organizationId,
            code: { $in: TARGET_CODES },
          },
          {
            _id: 1,
            organizationId: 1,
            code: 1,
            name: 1,
            type: 1,
            normalSide: 1,
            active: 1,
            isSystem: 1,
          },
        ).lean();

        const found = new Set(accounts.map((account: any) => account.code));

        for (const account of accounts) {
          write(
            `ACCOUNT | ${account.code} | ${account.name} | type=${account.type} | normalSide=${account.normalSide} | active=${account.active} | system=${account.isSystem}`,
          );
        }

        for (const code of TARGET_CODES) {
          if (!found.has(code)) write(`MISSING ACCOUNT | ${code}`);
        }

        const duplicateCodes = await accountModel.aggregate([
          { $match: { organizationId } },
          { $group: { _id: '$code', count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
        ]);

        write(`Duplicate account codes: ${duplicateCodes.length}`);

        for (const duplicate of duplicateCodes) {
          write(`DUPLICATE | ${duplicate._id} | count=${duplicate.count}`);
        }
      }

      write('\n--- Global target account counts ---');

      for (const code of TARGET_CODES) {
        const count = await accountModel.countDocuments({ code });
        write(`${code}: ${count}`);
      }
    }

    // -------------------------------------------------------
    // 4. JOURNAL ENTRY AND JOURNAL LINE EVIDENCE
    // -------------------------------------------------------

    section('4. JOURNAL ENTRY AND JOURNAL LINE INSPECTION');

    if (!organizationModel || !journalEntryModel || !journalLineModel) {
      write('Journal inspection incomplete: one or more required models unavailable.');
    } else {
      const orgs = await organizationModel.find(
        {},
        { _id: 1, name: 1 },
      ).lean();

      for (const org of orgs) {
        const organizationId = String(org._id);

        write('');
        write(`JOURNAL ORGANIZATION | ${org.name} | ${organizationId}`);

        const entryCount = await journalEntryModel.countDocuments({
          organizationId,
        });

        const lineCount = await journalLineModel.countDocuments({
          organizationId,
        });

        write(`Journal entries: ${entryCount}`);
        write(`Journal lines: ${lineCount}`);

        const entrySamples = await journalEntryModel.find(
          { organizationId },
        ).sort({ createdAt: -1 }).limit(5).lean();

        const lineSamples = await journalLineModel.find(
          { organizationId },
        ).sort({ createdAt: -1 }).limit(10).lean();

        write('\nJournal entry sample field names:');

        if (entrySamples.length === 0) {
          write('No journal entries found.');
        } else {
          write(Object.keys(entrySamples[0] as object).join(', '));
          write('Latest sample records:');

          for (const entry of entrySamples) {
            write(safeJson(entry));
          }
        }

        write('\nJournal line sample field names:');

        if (lineSamples.length === 0) {
          write('No journal lines found.');
        } else {
          write(Object.keys(lineSamples[0] as object).join(', '));
          write('Sample records:');

          for (const line of lineSamples) {
            write(safeJson(line));
          }
        }

        const lineFields = journalLineModel.schema.paths;
        const possibleAccountFields = [
          'accountId',
          'account',
          'chartOfAccountId',
          'accountCode',
        ];

        const possibleDebitFields = [
          'debit',
          'debitAmount',
          'amountDebit',
        ];

        const possibleCreditFields = [
          'credit',
          'creditAmount',
          'amountCredit',
        ];

        write('\nDetected journal-line field candidates:');
        write(
          `Account fields: ${possibleAccountFields.filter(field => lineFields[field]).join(', ') || 'NOT DETECTED'}`,
        );
        write(
          `Debit fields: ${possibleDebitFields.filter(field => lineFields[field]).join(', ') || 'NOT DETECTED'}`,
        );
        write(
          `Credit fields: ${possibleCreditFields.filter(field => lineFields[field]).join(', ') || 'NOT DETECTED'}`,
        );

        const entryFields = journalEntryModel.schema.paths;
        const possibleStatusFields = [
          'status',
          'state',
          'posted',
          'isPosted',
        ];

        write(
          `Journal status candidates: ${possibleStatusFields.filter(field => entryFields[field]).join(', ') || 'NOT DETECTED'}`,
        );
      }
    }

    // -------------------------------------------------------
    // 5. TENANT ISOLATION AND INDEX EVIDENCE
    // -------------------------------------------------------

    section('5. TENANT ISOLATION AND INDEX EVIDENCE');

    for (const [name, model] of models) {
      if (!model) continue;

      write(`\nMODEL INDEXES | ${name}`);

      try {
        const indexes = model.schema.indexes();

        for (const [keys, options] of indexes) {
          write(
            `${safeJson(keys)} | options=${safeJson(options)}`,
          );
        }
      } catch (error) {
        write(`INDEX INSPECTION ERROR | ${String(error)}`);
      }
    }

    write('\nTenant-isolation source references are included in Section 1.');
    write('Database index evidence is reported above.');
  } catch (error) {
    write('');
    write('AUDIT ERROR');
    write(String(error));
    write(error instanceof Error ? error.stack || '' : '');
  } finally {
    if (app) {
      try {
        await app.close();
        write('\nNest application context closed.');
      } catch (error) {
        write(`Application shutdown warning: ${String(error)}`);
      }
    }
  }

  // ---------------------------------------------------------
  // 6. FINAL EVIDENCE SUMMARY
  // ---------------------------------------------------------

  section('6. AUDIT COMPLETION SUMMARY');

  write('This report gathers source-code, test, schema and database evidence.');
  write('It does not itself prove that every business workflow is correct.');
  write('A source reference is not proof of successful journal posting.');
  write('A schema field is not proof of balanced journal transactions.');
  write('Tests must be executed separately to establish runtime test results.');
  write('No seed, update, delete, journal-posting or migration operation was called.');

  const finished = new Date();
  write(`\nAudit finished: ${finished.toISOString()}`);

  const timestamp = finished
    .toISOString()
    .replace(/[:.]/g, '-');

  const reportDirectory = path.join(ROOT, 'reports');

  if (!fs.existsSync(reportDirectory)) {
    fs.mkdirSync(reportDirectory, { recursive: true });
  }

  const reportPath = path.join(
    reportDirectory,
    `phase197-6-consolidated-audit-${timestamp}.txt`,
  );

  fs.writeFileSync(reportPath, report.join('\n'), 'utf8');

  console.log('\n========== PHASE 197.6 REPORT ==========');
  console.log(report.join('\n'));
  console.log(`\nREPORT SAVED: ${reportPath}`);
}

main().catch(error => {
  console.error('CONSOLIDATED AUDIT FAILED:', error);
  process.exitCode = 1;
});
