# C3C Android agent — independent pure-math peer review

2026-10-27. Read-only review of root-owned `kernel-contract.ts`, `kernel-shared.ts`, `kernel-validation.ts`, `solver.ts`, `forecast.ts`, and the original 18 test definitions in `tests/hr-roster-planning-math.test.ts`. Also traced current forecast assembly in `sources.ts`/`forecasts.ts` only to establish reachability. No root runtime, database, service or existing test was changed. The three small synthetic reproductions below were run from ignored `work/`; they are not three additional passing suite tests.

## Findings reported immediately to root

1. **Minimum rest context misses a preceding business-date source.** `requiredPlanningContext` uses `max(1, ceil(minRestMinutes/1440), maxConsecutiveDays)` as its lookback. For 2026-06-01 (Monday), 600-minute rest and no caps, current full display context begins 2026-05-31. A duty whose business date is 2026-05-30, from23:59 to next23:59, falls outside it but leaves only one minute before a June1 midnight duty. The omitted duty can therefore make the generated result incorrectly feasible. Giving the kernel an artificially wider complete context still does not solve ambiguous-source handling: `staticRejection` independently recomputes a narrower constraint context and ignores an unknown May30 source. Capture both constraint dates and the previous business-date source capable of spilling into those dates. The same rationale applies to consecutive actual-day lookback.
2. **Current forecast double-counts adjacent overlapping sources.** A November1 22:00→November2 10:00 duty plus November2 09:00→17:00 produces known1080 minutes on November2. The intervals overlap for60 minutes. `forecastRosterPerson` sums duty slices, while `sources.ts` marks only per-cell resolution conflicts unknown; it does not mark adjacent-day overlap unknown. The contract requires ambiguous conflicting sources to be unknown; a legal union interpretation would instead yield1020, never1080. The solver detects such overlap, but the independent current-forecast path does not run solver constraint rejection.

Reproduction: `node --import tsx work/m2c3c/math-peer-repro.ts`. Captured output: `work/m2c3c/math-peer-repro.txt`.

Observed results before root fixes: context startsMay31 and resultfeasible; wider supplied context plus ambiguousMay30 stillfeasible; overlapping forecastknown1080. No production/private data used.

## Reviewed behavior that matches the intended boundaries

- Break intervals are normalized/unioned without mutating inputs, and midnight splitting uses positive half-open actual-date net slices. Outer shift bounds govern overlap/rest while net intervals govern work/leave.
- Site and every required skill cover each occupied date, including overnight continuation. One person/day and distinct slot IDs prevent a multi-skilled worker from satisfying multiple heads on that day.
- Fixed matching duties can satisfy a demand once. Unknown-site fixed duty cannot satisfy a site demand; explicit unassigned/locked days remain unavailable and are not silently replaced.
- Solver uses deterministic finite-domain search, a separate whole-result validator, distinct exhausted/proven-infeasible states and no optimality claim. Max-node/check exhaustion returns no publishable assignment array.
- Canonical ID ordering removes only permutations of identical demand slots. Root's later capacity optimization additionally skips a candidate when too few higher canonical IDs remain for the same demand; this is a necessary combination-size condition, not an arbitrary greedy rejection.
- Validation checks demand cardinality, duplicate person/day/slot, source kind/fixed-ID consistency, overlapping duty, minimum rest, actual-date streaks and full selected cap windows. Day/week/month cap totals include unchanged fixed duty at other sites. Previous-night and out-of-range window tests exist, though they did not cover the lookback defect above.
- Current forecast separates known empty published schedule from unknown context and sets `actualIncluded:false`; actual usage is projected separately by the service. There is no planned overtime derivation or actual-time exception consumption in the pure kernel.

## Test and performance limits

The original18 tests include343 small independent brute-force matching matrices inside one test;343 must not be reported as343 additional tests. The newly added100-person/31-day/1000-slot capacity test was observed as a definition; its running result is owned by root and is not independently claimed here. Bounded search limits choices/checks, not a production CPU or elapsed-time guarantee. Source preparation and actual DB authorization are outside the pure solver tests; SQLite/D1 and service scope acceptance remain necessary.

## Root fix and independent recheck

Root corrected both findings: context starts one business day earlier for preceding overnight origins (including the static unknown-context check); current forecast marks overlapping occupied actual dates with `overlapping_roster_duties` and null minutes. Read the revised code and ran `node --import tsx work/m2c3c/math-peer-fixed-check.ts`: three targeted checks passed, covering the required source date, a real fixed-duty minimum-rest rejection plus ambiguous-source rejection, and unknown overlapping forecast/day/week/month values. Output is `math-peer-fixed-check.txt`. The initial repro/output remain retained; its first explanatory string is a description of the original defect, not a claim against the fixed source.

Root reports21 product tests (including2 added regressions and1 capacity test) after repair; this peer did not rerun that full suite or count its targeted checks as more product tests. Root reports the capacity sample at100people/31days/1000slots with1000nodes/4100checks; this does not certify production CPU. Current bounded peer review has no remaining reproduced correctness finding in the reviewed pure-math scope.
