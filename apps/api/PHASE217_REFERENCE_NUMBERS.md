# Phase 217 — Central reference numbers

## Scope

The first rollout covers the Workforce register:

- Workers: `WRK-{ORGANIZATION-SLUG}-{UTC-YEAR}-{SEQUENCE}`
- Workforce assignments: `WFT-{ORGANIZATION-SLUG}-{UTC-YEAR}-{SEQUENCE}`
- Labour entries: `LAB-{ORGANIZATION-SLUG}-{UTC-YEAR}-{SEQUENCE}`

The sequence is six digits and grows beyond six digits without truncation. Organization slugs are globally unique in the Organizations collection. Existing worker and task codes are preserved; legacy labour entries without `entryCode` remain valid.

## Allocation guarantees

- Allocation is performed only by the API.
- MongoDB `$inc` atomically allocates each sequence value.
- The sequence key is scoped by organization, document type and UTC year.
- A unique sequence index prevents duplicate counter documents.
- Worker and task collections retain their organization-scoped unique reference indexes.
- Labour entries use a partial unique index so older records without `entryCode` remain compatible.
- Cancelled or failed creations may leave gaps. Numbers are never reused.
- Existing legacy codes are checked before a candidate is accepted.

## Database migration

Back up the database and verify the target connection before installing indexes. From `apps/api` run:

```powershell
$env:MONGODB_URI = "<your-mongodb-uri>"
npm run migrate:phase217:reference-numbers
```

The migration checks for duplicate worker codes, task codes, sequence rows and non-empty labour-entry references before creating indexes. It does not rewrite or renumber business records.

## Tests

Run the focused tests from `apps/api`:

```powershell
npm test -- --runInBand src/common/reference-numbers/reference-number.service.spec.ts src/workforce/workforce.service.spec.ts
```

Then run the API build:

```powershell
npm run build
```

Do not deploy the new allocator until the unique sequence index has been installed successfully.
