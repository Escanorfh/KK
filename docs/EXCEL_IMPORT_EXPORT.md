# Excel Import, Export & Reporting (Phase 5)

This guide describes the stable Arabic Excel workflow implemented in Phase 5. The web UI exposes it through the `/import` (مركز Excel) and `/reports` (التقارير) pages. The desktop app prefers the REST API when online and falls back to narrow IPC backed by SQLite and the Outbox when offline or the server is unreachable.

## 1. Template Versioning Policy

- Current version: **v1**.
- The version is written in the `تعليمات` sheet of the generated template and returned as `templateVersion` by preview responses.
- The importer reads the sheet `بيانات_الأصناف` (or the first worksheet) and matches headers by their exact Arabic names. Header normalization trims surrounding whitespace.
- v1 headers are a fixed contract. Adding a new **optional** column may be considered additive, but any rename, removal, reordering dependency, or changed validation rule requires a new version (v2, etc.).
- The system must never silently reinterpret a v1 file under a later incompatible schema. Unknown extra columns are ignored; required v1 columns must be present.
- Both online and desktop template generators emit the same v1 sheet and columns.

## 2. Template Schema

Sheet: `بيانات_الأصناف` — one row = one item line. Multiple rows with the same `مفتاح_المجموعة` become one disbursement permit.

| Header (Arabic) | Key | Required | Meaning / rule |
| --- | --- | --- | --- |
| `مفتاح_المجموعة` | `groupKey` | Yes | Any stable shared value grouping item rows into one permit. Paper number may repeat, so this key is not the database ID. |
| `رقم_الإذن` | `permitNumber` | Yes | Paper permit number, stored as ordinary text. No uniqueness constraint. |
| `تاريخ_الإذن` | `permitDate` | Yes | `YYYY-MM-DD` or a real Excel date cell. |
| `المشروع` | `project` | Yes | Must exactly match an active, non-deleted registered project name. |
| `القطاع` | `sector` | No | If filled, must match an active registered sector. Empty means no sector. |
| `جهة_الطالب` | `requestingEntity` | Yes | Must match an active, non-deleted registered requesting entity. |
| `ملاحظات_الإذن` | `permitNotes` | No | Permit-level notes. Must be consistent across rows in a group. |
| `اسم_الصنف` | `itemName` | Yes | Item name for this line. |
| `الكمية` | `quantity` | No | Numeric, >= 0. Empty is stored as NULL, not invented as zero. |
| `الوحدة` | `unit` | No | If filled, must match an active registered unit. Empty is allowed and quantity is not aggregated across units. |
| `ملاحظات_الصنف` | `itemNotes` | No | Item-line notes. |

The generated template includes two italic example rows (`G-001`) and a `تعليمات` sheet. Example rows are skipped by the parser. Reference names are matched case-insensitively after trimming, but no reference row is ever auto-created.

## 3. Import Workflow

1. **Download** the v1 template.
2. **Fill** one row per item; repeat `مفتاح_المجموعة` for items on the same permit.
3. **Preview** by uploading the workbook with a client-generated `operationId`.
4. **Review** separate valid permits and invalid rows/errors. Preview is read-only: no permit or reference data is written.
5. **Explicit confirm**: choose either `import_valid` or `cancel`. There is no implicit save after preview.
6. **Commit** reuploads the same file and `operationId`. The server reparses it, revalidates against current active references, and commits only valid groups in one transaction.
7. **Final summary** shows accepted permits and rejected rows. History records operation status, counts, file hash, template version, user/device attribution, and completion time.

### Validation Rules
- Required fields must be present; date must parse to `YYYY-MM-DD`; quantity must be numeric and non-negative.
- Project, sector, requesting entity, and unit names must resolve to active registered reference data.
- Exactly duplicated rows are flagged; the second and later copies are invalid.
- All rows in a group must share the same permit header values. A group with any invalid row is rejected as a whole because one permit cannot be partially imported.
- `invalidRowCount` counts every source row in rejected groups, including otherwise-valid sibling rows.
- Missing `مفتاح_المجموعة` produces a warning and automatic grouping by permit header; this can unintentionally merge similar permits, so the explicit key is recommended.
- Duplicate **paper permit numbers** across different groups are allowed and are not errors.

### Commit Safety
- `operationId` is explicit and unique in `import_operations`. A second commit of the same committed ID returns `409 DUPLICATE_IMPORT`.
- Commit uses `INSERT ... ON CONFLICT (operation_id) DO NOTHING` as a claim inside the transaction; permits, items, history, and audit logs are written atomically.
- Audit events (`import.started`, `import.committed`, `import.cancelled`, `import.failed`, and `permit.created` with `source: "excel_import"`) use the authenticated user/device, not workbook content.
- Imports **create new permits only**. There is no Excel overwrite/update path; use the normal permit edit flow with `version` for corrections.
- If any later insert fails, the whole import transaction rolls back and no permit is left behind.

## 4. Export

`GET /api/excel/export/permits` (or `desktop:excel:export`) downloads an Arabic `.xlsx` with permit headers and item lines. Supported filters: `projectId`, `sectorId`, `requestingEntityId`, `dateFrom`, `dateTo`. Soft-deleted permits are excluded by default.

Safety rules:
- Result set is capped at 10,000 item rows to keep serverless memory bounded.
- Text values starting with `=`, `+`, `-`, `@`, tab, or CR are prefixed with `'` so spreadsheet applications treat them as text, not formulas.
- Numeric quantities remain numeric cells; they are not converted to text.

## 5. Reports

`GET /api/reports/permits` (or `desktop:reports:permits`) supports date, project, sector, requesting entity, and creator filters. It returns total permits, breakdowns by project/sector/requesting entity, top item names, quantity by unit, and daily/monthly counts.

Quantity totals are computed only for item lines with a registered unit and a numeric quantity; unitless or free-text-only items are excluded from quantity totals. Quantities are never merged across different units. Desktop reports are marked `isLocal: true` and may be incomplete until sync finishes.

## 6. Security Limits

- All REST Excel/report endpoints require authentication.
- Uploads are multipart `file`, max **5MB**, `.xlsx` extension plus accepted MIME type plus ZIP magic bytes (`PK\x03\x04` / `PK\x05\x06`). Extension alone is not trusted.
- Malformed workbooks, missing required headers, and ExcelJS parse failures are rejected with `INVALID_EXCEL` without writing data.
- Imported cell text is stored as text; no formula is executed.
- No file is persisted to the serverless filesystem; processing is in-memory and bounded.
- Desktop IPC validates session, operation ID, mode, size, and ZIP signature before reading the workbook.

## 7. Offline Desktop Behavior

- `desktop:excel:template`, `desktop:excel:preview`, `desktop:excel:commit`, `desktop:excel:history`, `desktop:excel:export`, and `desktop:reports:permits` are exposed only through preload IPC.
- Preview validates against cached active reference data. Unknown references make rows invalid; offline reference-data administration is not available.
- `cancel` records local history only. `import_valid` writes local permits/items, import history, and one pending `create` Outbox operation per imported permit in a single SQLite transaction.
- Duplicate local `operationId` is rejected via `local_meta` keys. Imported permits appear as local-only/pending-sync in the Sync Center until pushed.
- Automatic sync triggers after successful local commit (`syncNow("local-import")`); server-side per-op idempotency prevents duplicate central permits on retry.
