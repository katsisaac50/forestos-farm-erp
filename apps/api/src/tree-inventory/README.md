# ForestOS Plantation Row Register patch

## Scope
Adds a permanent, tenant-scoped physical Plantation Row Register to Tree Inventory.

- Row codes are generated server-side as `<blockId>-ROW-0001`, `<blockId>-ROW-0002`, etc.
- The counter is scoped to organisation + canonical block and uses MongoDB atomic `$inc`.
- Row creation validates the block in the active tenant and writes an audit event in the same UnitOfWork transaction as the row.
- Census rows can reference `plantationRowId`; the canonical rowCode is resolved from the registered row and cross-tenant / cross-block IDs are rejected.
- Existing clients may still submit the legacy `rowCode` field without `plantationRowId` for compatibility. New workflows must use `plantationRowId`; legacy unlinked rows are not silently migrated.

## Files
Copy the eight TypeScript files in this folder over the corresponding files in:
`apps/api/src/tree-inventory/`

## MongoDB indexes
Run once against the ForestOS database after deploying the API. These collections are new; the commands are idempotent.

```javascript
db.plantation_rows.createIndex(
  { organizationId: 1, blockId: 1, rowCode: 1 },
  { unique: true, name: "uniq_plantation_row_code_per_block" }
);
db.plantation_rows.createIndex(
  { organizationId: 1, blockId: 1, sequenceNumber: 1 },
  { unique: true, name: "uniq_plantation_row_sequence_per_block" }
);
db.plantation_rows.createIndex(
  { organizationId: 1, blockId: 1, status: 1 }
);
db.plantation_row_sequences.createIndex(
  { organizationId: 1, blockId: 1 },
  { unique: true, name: "uniq_plantation_row_sequence_tenant_block" }
);
```

## API
- `GET /api/tree-inventory/plantation-rows?blockId=BLK-001&status=active`
- `POST /api/tree-inventory/plantation-rows`
  ```json
  { "blockId": "BLK-001", "notes": "North-to-south physical row" }
  ```
  Returns the generated permanent row identity, e.g. `BLK-001-ROW-0001`.
- Census row creation accepts `plantationRowId`; `rowCode` becomes optional when that ID is supplied.

All calls require the normal authenticated session and `X-Organization-Id`. Row registration is restricted to owner/admin/manager; listing is available to tenant read roles.

## Important operational notes
1. Do not manually insert or renumber plantation rows.
2. Do not delete sequence documents. If a sequence document is missing, the service recovers its initial high-water mark from existing row records.
3. Concurrent requests use an atomic counter. A transient MongoDB transaction conflict may require retrying the request; it must not be worked around by manually choosing a row code.
4. This patch is backend-first. The existing Tree Inventory page has not been changed to provide a row-register UI. Use the API for initial validation; a collapsed-by-default UI workflow should be a separate frontend milestone.
5. The previous census campaign and its unsubmitted field figures are unaffected.
