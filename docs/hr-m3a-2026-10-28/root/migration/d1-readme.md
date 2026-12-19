# M3A 0013 isolated local D1 migration validation

Status: passed on 2026-10-28. This is one standalone migration probe, not an additional case in the whole-HR test total and not a remote Cloudflare deployment. Android candidate01 and all application/runtime sources were unchanged.

## Inputs and isolation

- Migration: `migrations/d1/0013_payroll_settlement.sql`, SHA256 `f369c81933fdc8fb9fbdc3605d9ee22960a74f3248daa2b9a657c16703e28ec8`, exactly 26 SQL statements. The script asserts the same hash before and after execution; any later migration change requires a new run.
- Pre-migration backup: `work/m3a/backups/pre0013-candidate1.db`. SHA256 before and after: `d71863298ec260b4e3600854ba1d5d8b7d1cc00a52ec17c5a524f6bd7eea80e8`.
- `extract-schema.py` opens the backup with SQLite `mode=ro` and `query_only=ON`, querying only `sqlite_master`. It copies 313 schema objects including 117 old tables to a new schema-only database. No application rows are read or copied from the backup.
- `tests/helpers/local-d1.ts` creates an isolated workerd D1 instance from that DDL. No application environment loader, remote account, configured app database, or HTTP business service is used.
- The probe seeds 13 synthetic structural rows: one company, one person, four historical payrolls, one advance, one allocation, four payments/reversal/refund rows, and one JSON operation receipt. Three payrolls deliberately have the same person and month. These direct database fixture rows do not represent service-level creation/approval acceptance.
- Both isolated SQLite and workerd receive the same synthetic inputs. Before migration, every old table's original-column values match between them; 110 of the 117 tables remain empty. The isolated storage is retained in this ignored directory for inspection.

## Actual checks

| Check | Result |
| --- | --- |
| 26 DDL statements plus a final invalid payroll amount update | Expected CHECK failure; the entire DDL batch rolls back, restoring exact schema and every original-column value in all 117 tables |
| Original 26-statement migration | Succeeds; seven new tables exist and remain empty |
| Existing payrolls | All four gain `mode=legacy_manual`; `current_calculation_id`, `period_control_id`, and `replaces_payroll_id` remain null |
| Existing duplicate person/month | All three old rows remain; no implicit reconciliation or deletion |
| Original columns and historical JSON | All 117 table snapshots match; three strings including whitespace and UTF-8 are byte-exact |
| Payments, advance, allocation and reversal references | Preserved; invalid old payment/allocation FK writes are rejected |
| New payroll references and mode | Invalid calculation/period FK and invalid mode writes are rejected without changing data |
| Repeat migration | Expected `already exists` failure; schema, old columns, new defaults and empty new tables remain unchanged |
| D1 `foreign_key_check` | Zero violations |
| Binding budget | Maximum 19 parameters per seeded statement; migration statements use zero, below 100 |

Successful migration uses one D1 batch with 26 statements. The injected-failure batch uses 27 statements. Timing and parameter metrics are recorded in `run-01/result.json`; they are local measurements, not production performance guarantees.

## Integrity-check boundary and retained setup error

The D1 API rejects `PRAGMA integrity_check` with `D1_ERROR: not authorized: SQLITE_AUTH`. It is recorded as unsupported, not passed. After workerd was disposed, `verify-storage.py` opened only its actual isolated D1 SQLite file in read-only mode: `integrity_check=ok`, zero FK violations, four old payroll rows and seven empty new tables. Its bytes and the original backup bytes were unchanged by this inspection. This is a persistence-file integrity check, not evidence that the D1 API supports that pragma.

The first storage-discovery helper assumed there would be only one SQLite file under the workerd persistence directory. Workerd also creates cache and metadata files, so this helper failed before opening any file. `storage-discovery-attempt01.txt` preserves that failure; the corrected helper targets `d1/miniflare-D1DatabaseObject`, excludes `metadata.sqlite`, and the second attempt passed. No migration or business source changed, and no migration rerun was needed.

## Reproduction and evidence

From the repository root, on a fresh `run-01` output directory (the extractor refuses overwrite):

```powershell
python work/m3a/migration-d1/extract-schema.py
node --import tsx work/m3a/migration-d1/probe.ts
python work/m3a/migration-d1/verify-storage.py
```

- `run-01/schema-provenance.json`: schema-only extraction and backup hashes.
- `run-01/probe.txt`: raw successful D1 probe output.
- `run-01/result.json`: per-table original columns/row counts/hashes, migration assertions and D1 metrics.
- `run-01/storage-discovery-attempt01.txt`: retained helper discovery failure.
- `run-01/storage-integrity-attempt02.txt` and `storage-integrity.json`: passed persistence integrity proof.
- `run-01/evidence-manifest.json`: current scripts, helper inputs, migration and evidence hashes; not a replacement for fixed execution hashes in the reports.

Safety review: only hardcoded schema identifiers and explicit synthetic seed values reach SQL; identifier quoting validates names. New storage is constrained to this ignored directory; no deletion, production migration, real-data copy, credentials, external message, or remote deployment occurs. This report is preparation evidence under `work/`, not a frozen public delivery archive.
