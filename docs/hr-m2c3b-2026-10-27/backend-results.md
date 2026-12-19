# C3B backend acceptance

Baseline: `f175c4a`. Final isolated SQLite: **18 passed, 0 failed, 0 skipped**. Final local Cloudflare D1/workerd: **the same 18 passed, 0 failed, 0 skipped**. Each run comprises 16 named service cases plus two capacity cases; these are not 36 different requirements. The SQLite incremental migration suite separately passed 3/3.

The module freezes independent adjustment/allowance quantities. Confirmation, replacement and cancellation do not change canonical time or C3A consumption. Amounts remain null and payroll adoption is outside this batch. Formula examples are customer configuration checks, not legal approval.

## Commands and evidence

Both service runs used:

```powershell
$env:HR_WORK_QUANTITIES_RICH_CAPACITY='1'
$env:HR_WORK_QUANTITY_CAPACITY='1'
# D1 run additionally:
$env:HR_WORK_QUANTITIES_D1='1'
$env:HR_QUANTITY_RICH_METRICS_PATH='work/m2c3b/rich-capacity-d1-metrics-acceptance.json'
npx --yes pnpm@10.20.0 exec tsx --test tests/hr-work-quantities.test.ts tests/hr-work-quantities-rich-capacity.test.ts tests/hr-work-quantities-capacity.test.ts
```

SQLite ran in a separate process without the D1 flag. [SQLite final log](backend/backend-capacity-sqlite-acceptance.txt), [D1 final log](backend/backend-capacity-d1-acceptance.txt), [rich capacity measurements](backend/rich-capacity-d1-metrics-acceptance.json), [migration log](backend/migration-sqlite.txt). Migration command: `npx --yes pnpm@10.20.0 exec tsx --test tests/hr-db-push.test.ts`.

## Named behavior coverage

| ID   | Exact test title                                                                                                       | SQLite / local D1 |
| ---- | ---------------------------------------------------------------------------------------------------------------------- | ----------------- |
| BE01 | unconfigured is explicit; policy.test is manager-only and never persists empty or matching examples                    | Pass / Pass       |
| BE02 | publication enforces formula/applicability, immutable chain/code and monotonic effective dates                         | Pass / Pass       |
| BE03 | competing chain publications require exact latest ID; same-day newest expires without reviving old rate                | Pass / Pass       |
| BE04 | concurrent confirmation claims once; loser has no status/receipt/audit partial effects                                 | Pass / Pass       |
| BE05 | overlapping periods cannot reclaim same source after policy unit/per-site changes; stacking checks existing statements | Pass / Pass       |
| BE06 | exact statement and paginated list enforce whole current site scope; rates and reasons are private                     | Pass / Pass       |
| BE07 | never-confirmed cancelled draft stays private even to target; confirmedOnly filters SQL total for managers             | Pass / Pass       |
| BE08 | cross-company IDs, exact receipt actor/scope and payload mismatch are rejected after binding or role changes           | Pass / Pass       |
| BE09 | confirming bound self is forbidden even when a different HR created the statement                                      | Pass / Pass       |
| BE10 | complete real correction→calculation→approved linked time yields rich late/OT once and one real session                | Pass / Pass       |
| BE11 | modified linked minutes cannot borrow old detailed buckets, but explicit canonical-only allowances remain usable       | Pass / Pass       |
| BE12 | overnight rich group requires both linked actual dates and full supervisor site/date scope                             | Pass / Pass       |
| BE13 | a real source mutation at the write batch boundary rolls back confirmation, claims, receipt and audit                  | Pass / Pass       |
| BE14 | confirmation and cancellation race has one CAS winner and claims follow the committed state                            | Pass / Pass       |
| BE15 | next-actual-month approved payroll freezes confirm/replacement/cancel without deleting historical claims               | Pass / Pass       |
| BE16 | work-quantity reasons remain in manager audit only, not finance time-read/audit-read workspace                         | Pass / Pass       |

BE10 uses real correction, approval, saved calculation, draft creation and time approval commands; it does not claim real device/biometric capture. BE11 deliberately changes the stored linked time in an isolated fixture to check conservative rejection of borrowed rich detail. BE13 injects a real time mutation at the actual atomic batch boundary and verifies no partial statement, claim, receipt or audit effects. BE15 covers the next actual calendar month of an overnight source, not merely its business date.

## Capacity measured through actual service functions

31 rich days were prepared through 31 complete synthetic command chains. The 1000-source fixture deliberately seeds approved canonical rows with SQL, then runs the real preview/create/confirm/detail/replay/replace/cancel services; it is not presented as 1000 HTTP approvals. It verifies whole-input rejection for 1001 sources and excessive output without partial artifacts.

| 31 rich-day operation      | Binding calls | Batches | SQL statements | Max bindings/statement | Max bound value bytes |
| -------------------------- | ------------: | ------: | -------------: | ---------------------: | --------------------: |
| preview-rich31             |             8 |       2 |             19 |                      8 |                  1210 |
| create-rich31              |             9 |       3 |             38 |                     16 |                 78348 |
| confirm-rich31             |            14 |       3 |             47 |                     13 |                 16431 |
| replay-rich31              |             4 |       0 |              4 |                      3 |                    36 |
| detail-rich31              |            14 |       4 |             26 |                      8 |                  1210 |
| employee-detail-rich31     |            12 |       4 |             24 |                      8 |                  1210 |
| foreman-detail-rich31      |            12 |       4 |             24 |                      8 |                  1210 |
| replace-rich31             |            11 |       3 |             41 |                     16 |                 78348 |
| confirm-replacement-rich31 |            16 |       3 |             52 |                     13 |                 16431 |
| cancel-rich31              |             7 |       1 |             14 |                     12 |                   156 |

| 1000-source / 2000-line operation | Binding calls | Batches | SQL statements | Max bindings/statement | Max bound value bytes |
| --------------------------------- | ------------: | ------: | -------------: | ---------------------: | --------------------: |
| preview-1000-sources-2000-lines   |             8 |       2 |             19 |                      8 |                   404 |
| create-2000-lines                 |             9 |       3 |             76 |                     16 |               1245342 |
| confirm-2000-lines                |            13 |       3 |            123 |                     13 |                824001 |
| confirm-exact-replay              |             4 |       0 |              4 |                      3 |                    36 |
| detail-2000-lines                 |            13 |       4 |             25 |                      8 |                 39001 |
| replace-2000-lines                |            11 |       3 |             79 |                     16 |               1245342 |
| confirm-replacement-2000-lines    |            15 |       3 |            128 |                     13 |                824001 |
| cancel-2000-lines                 |             6 |       1 |             12 |                     12 |                   156 |
| preview-reject-over-2000-lines    |             8 |       2 |             19 |                      8 |                   404 |

All measured service operations stayed below the 40-call service budget. A batch counts as one binding call while its SQL statement count is separately shown. Authentication was excluded; the earlier independent 4-call authentication example is only a planning allowance, not a measured combined C3B HTTP request. These local results do not validate production CPU, latency or daily allowances.

The 31-day, 1000-source and 2000-line limits also share an explicit byte budget: the statement result plus compact private source and scope JSON must fit 1,900,000 bytes; the temporary whole-claim binding has the same cap. Rich source detail is not manufactured when evidence is incomplete. All final tests include the last claim-binding budget check.

## Failures retained and repaired

- [Initial service run](backend/backend-sqlite-first.txt): 6 pass / 7 fail including the cleanup hook. Fixtures had inactive profiles, duplicate employee binding and an already-blocked stacking combination; two array comparisons crossed driver realms. Cleanup also reported Windows EBUSY on that failing run. These were retained and corrected without relaxing business permissions.
- [Second service run](backend/backend-sqlite-second.txt): 11 pass / 1 fail from the remaining cross-realm comparison. Later 12-case logs remain archived; the final suite adds BE13–BE16 and both capacity cases.
- [First maximum-capacity failure](backend/capacity-sqlite-first.txt) exposed a real ready-preview/create mismatch at the earlier 1 MiB storage bound. [The intermediate attempt](backend/capacity-sqlite-second.txt) still blocked the supported fixture. Compact private state now stores each fact once and a claim fingerprint instead of duplicated claims; aligned preview/save byte bounds and both final engine lifecycles passed.
- A review also corrected overly strict null-site supervisor scope and added the final page-scope recheck. The final tests verify positive whole-scope reads as well as revocation denial.

## Boundaries and integrity

Session/CSRF/no-store route wiring and error minimization were manually reviewed; full HTTP/UI/mobile results belong to their own reports. Root-owned math/oracle and invariant tests are not counted again here. This report does not validate payroll amounts, lawful deductions/entitlements, a constraint solver, production deployment or other HR database providers.

Supplemental [real Web response-loss proof](backend/web-recovery-proof.json): the isolated proxy truncated exactly one successful upstream confirmation response; the unchanged retry matched request-key/body/result hashes. Query-only verification found one confirmation receipt and audit, version 2 and seven unique active claims. The Web agent subsequently tested a legitimate replacement: the old statement became superseded/version 3, its confirmation time and single receipt/audit remained unchanged, and its seven historical claims became inactive. Both observations and the later-state assertion are retained with their times. The dedicated 3116 proxy was stopped; no main service or business state was changed by the verifier. Browser screenshots remain separate UI evidence.

Separately authorized [API-assisted Web fixtures](backend/web-assisted-fixtures.json) prepared one full-month two-site confirmed statement, one bound-HR self draft and 21 unconfirmed paging drafts in the synthetic Web company. The 24 original writes were journaled before transmission (23 create, one confirm); original keys and credentials remain private. These fixtures support subsequent UI permission/pagination checks and are not represented as UI-created data. Android, HTTP and older companies were untouched.

[Machine-readable results and SHA-256 manifest](backend-results.json) records the exact runtime, pure-math dependency, test and archived-log files. Regenerate after formatting with `node work/m2c3b/refresh-backend-evidence.mjs`; this refreshes hashes, not tests. No prior C3A evidence is modified.
