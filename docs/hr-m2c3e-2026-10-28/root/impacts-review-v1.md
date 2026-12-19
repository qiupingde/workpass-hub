# C3E impact capacity and paging review — v1

2026-10-28. Static peer review only; no database mutation, capacity execution, server operation, or runtime edit. Exact review source hashes are in `impacts-review-sources-v1.json`. The root agent owns the actual SQLite/D1 capacity and hidden-record pagination evidence.

## Finding and disposition

**MEDIUM performance: repeated correlated scan of captured impact JSON.** `impacts.ts:91` compares each actual record to `json_each(captured)` using four fields. At the supported 5000-record boundary this is quadratic tuple matching. `preview.ts:213` also loads and checks the first page during `prepareObservance`; `reads.ts:380` then loads/checks the requested page, duplicating the full comparison for GET impacts.

This was reported as a static concern first. Root subsequently measured the real local D1 path: approximately 12.0 seconds for 5000 preparation/page and 12.7 seconds for its atomic guard, confirming the concern. Those figures are root's execution report, not an independent rerun here. Root assigned backend to replace tuple matching with a set comparison while preserving count/membership guards, and to avoid unnecessary duplicate first-page work. **Fix and actual post-fix verification pending** at this review snapshot. Do not describe the current maximum as accepted merely because smaller cases pass.

## Reviewed correctness and permission properties

- `prepareImpacts` reads at most 5001 records and explicitly rejects more than 5000; it does not silently truncate the fingerprint or permit a partial adoption check. Company/person/date predicates are bound SQL parameters. Calendar-wide changes deliberately omit the person filter but retain company scope.
- The captured set is deterministic by record type/id. Count equality plus complete type/id/version/status membership checks detect insertion, removal, status change and version change. Zero-record captures still guard against later insertions. The final separate adopted-record guard is part of the same atomic write.
- `impactPage` applies the same `visible` predicate to both rows and COUNT before OFFSET/LIMIT. Leave/time use their existing own/review or dated-assignment read conditions. Quantity and entitlement rows require their existing management permissions. A payroll dependency never becomes a navigable row; only its safe category count and blocker code remain in the preview.
- `projectImpacts` rechecks leave/time visibility for returned IDs. If one of those records loses detail permission before projection, the page returns source-changed instead of returning a stale ID. All-target counts and visible-row totals are intentionally different concepts; the Web empty state says no **visible** records on this page.
- GET impacts requires manager permission, rebuilds the exact confirm/cancel context, compares the supplied preview fingerprint, validates recordType, and rechecks current membership before returning. The final dependency-set check detects page data changing during assembly. GET performs no adoption or mutation.
- Exact target links remain independently authenticated by their original readers. A preview's canOpenRecord is a navigation capability, not a write authorization. No reason, rate, private payroll ID or arbitrary route is supplied for a restricted dependency.
- Page/pageSize bounds are explicit (page up to 100000, size 1–50). SQL is parameterized; no raw caller-provided SQL, filesystem/network actions, HTML injection or secret logging were introduced in this path.

No additional reachable HIGH/MEDIUM access-control or integrity defect was found in the inspected path. This is not a concurrency or maximum-capacity execution claim. Root's 25-visible-plus-hidden-payroll test and post-fix 5000-record D1 run remain the execution evidence required for delivery.

## Documentation and freeze

Only `docs/HR-M2C3E-CONTRACT.md` was edited: corrected `personalCalendarDay` and escaped the `mine|manage` table parameter. That document alone was formatted. The 38 Web runtime files remain at the v1 frozen hashes. The earlier next-date preview projection finding is accepted and root reports the source fix plus a new regression assertion; its rerun is not claimed by this review.
