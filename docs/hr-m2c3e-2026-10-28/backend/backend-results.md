# C3E backend results

The owned backend implementation is frozen after **14/14 SQLite and 14/14 real local D1 service cases**, **12/12 selected old-feature D1 regressions**, and **3/3 SQLite migration/canonical-schema checks**. The two service runs exercise the same 14 cases. Root's whole-suite, independent migration/capacity, HTTP and UI results are separate evidence.

| Verification                                        | Result    | Evidence                             |
| --------------------------------------------------- | --------- | ------------------------------------ |
| HE01–HE14, isolated SQLite                          | 14 passed | [Log](service-sqlite-optimized2.txt) |
| HE01–HE14, real local workerd D1                    | 14 passed | [Log](service-d1-optimized2.txt)     |
| M1/C3B/C3D affected paths, real local D1            | 12 passed | [Log](affected-d1-second.txt)        |
| Incremental migration chain and canonical no-change | 3 passed  | [Log](migration-chain-second.txt)    |

The service cases cover immutable historical entries, personal day revision zero-to-one races, stable holiday identity, confirmation/replacement/cancellation and exact receipt recovery, the general managed-leave preview fingerprint, component conflict in both directions, legacy date claims, true SQL impact pagination and source guards, whole approved overnight PH evidence, and direct database constraint bypass attempts. [The JSON report](backend-results.json) maps each case and the current file hashes. [Manual security coverage](backend-security-review.md) covers all 29 owned source/migration/test files.

The final general fingerprint does not replace the separate funding fingerprint. An old managed client without the general fingerprint is accepted only on dates without personal revision history. Successful original-key replay is checked before current preview recomputation. Current reads require current identity/scope; employee history is independent of the active calendar and excludes never-confirmed drafts.

First failures are retained: [fixture balance failure](service-sqlite-second.txt), optimization [SQLite](service-sqlite-optimized.txt)/[D1](service-d1-optimized.txt) module-load failures and [compiler diagnosis](typecheck-progress6.txt), and [10-pass/2-fail old-feature regression](affected-d1-first.txt). The latter exposed day-only saved calendars being rejected by the old unconditional next-day kernel requirement; root fixed the required actual date set, and the same regression assertions passed. Final owned type checks had only the new routes pending normal generated route-tree build ([prebuild log](typecheck-progress7.txt)).

Root's independent 5000-row capacity test records both the earlier slow correlated JSON guard and the optimized EXCEPT tuple guard. It separately verifies unchanged sets, same-count identity/status/version changes and a 5001st phantom; its measurements must not be read as production performance guarantees. More than 5000 related impacts remains an explicit rejection. No prior JSON or canonical attendance/minute/funding record is rewritten by the classification command, and no payroll/legal entitlement is inferred.

The archived [service test](service-test.ts.txt), [migration-chain test](migration-chain-test.ts.txt) and [0012 SQL](0012_holiday_observances.sql.txt) preserve final bytes as text. Test/log hashes for earlier runs are not invented. These results were obtained in isolated fixtures; main-database migration and candidate services were managed by the root task.

## Independent real D1 incremental migration probe

The [standalone probe](d1-migration-probe.ts.txt) applies migrations 0000–0011 to a temporary database, seeds explicit synthetic historical leave/calculation/quantity JSON and duplicate valid PH dates in two companies, and copies that exact baseline into local workerd D1. The helper copies DDL only, so the probe explicitly copies the same synthetic seed and compares all original columns before starting 0012. No configured application database or main DB is opened.

The [final result](d1-migration-probe-result.json) and [log](d1-migration-probe-second.txt) prove full DDL plus anchor-backfill rollback after an injected final CHECK failure; successful migration preserves all 113 old tables' original column values and seven raw JSON strings byte for byte. Four unique company/date anchors are produced, the other three new tables start empty, and 15 direct negative constraints reject malformed dates, nullable lifecycle bypasses, duplicate current selections and invalid component election references. Foreign-key violations remain zero. The exact original anchor ID also survives retirement/reactivation in this structural probe; service lifecycle evidence remains HE03.

The [first run](d1-migration-probe-first.txt) reached an extra `PRAGMA integrity_check` after the required assertions and received D1 `SQLITE_AUTH`. Its [original script bytes](d1-migration-probe-first.ts.txt) are retained. The final report explicitly records that optional pragma as unsupported, rather than claiming it passed. The successful migration batch had 9 SQL statements, one D1 call and a maximum SQL size of 4572 bytes; the failure injection used 10 statements in one batch. This is one independent probe, not an additional test added to the already frozen whole-HR suite.
