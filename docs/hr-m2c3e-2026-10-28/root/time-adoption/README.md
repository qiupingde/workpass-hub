# C3E time adoption regression

Final source: tests/hr-holiday-time-adoption.test.ts
SHA256: 9b03982294b913a09e36098df6ab3c5c068055772dfeb7ca5b30d12ac4707991

4 distinct cases. Final isolated SQLite 4/4 and local workerd D1 4/4 passed, zero failed/skipped. First runs also 4/4 each; two TypeScript row annotations were then added and both providers rerun. All four logs are retained byte-for-byte.

- Legacy clock-only link, calculationId=null: real submit then approve preserve 95 canonical minutes and do not create a calculation.
- Derived overnight submitted row: change its prior business-date PH classification; approve rejects without receipt/audit; reject succeeds and saved JSON remains byte-identical.
- Successful approve with original key/body replays twice after source change; changed body with same key rejects; exactly one receipt/audit and one state transition.
- Full 10-person batch create/preview/save via service; inject final-person revision 0 to 1 immediately before the genuine submit SQL batch. All 10 draft states, versions, batch header, audit and receipt writes roll back. Same original command freshly prepares and commits once, then succeeds as replay after another revision change.

Only the new test file was added. No production/Android source changes, no main-database migration, no application or APK rebuild. Each execution dynamically imports the existing isolated fixture before any app runtime; that helper asserts its temporary database URL and provider. The legacy clock/source and stale historical observations are explicitly synthetic fixtures; they do not claim camera, raw-device, lifecycle, HTTP or native-UI coverage. The batch fault seam changes real data before the real transaction; SQL execution/rollback is not mocked.

Commands and raw-log/source hashes: results.json.
