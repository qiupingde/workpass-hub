# M2-C3C planned-work forecasting and constrained roster suggestions

Implementation contract, baseline `7728b4f`. This file defines the new batch; it does not claim that tests, migration or live acceptance have completed. Existing C3A actual limits, C3B quantities, canonical attendance/payroll and C2 saved JSON remain separate.

Client types: `src/config/hr/roster-planning.ts`. Pure solver types are internal, owned separately in `src/modules/hr/roster-planning/kernel-contract.ts`.

## Meaning and limits

Demand is date + company site + exact published shift + all required skills + headcount. One person per business day and at most one fulfilled demand slot for that day. Existing selected schedules, explicit unassigned entries and locked days are fixed. Unknown-site schedules occupy the person but cannot satisfy a site's demand. No source replacement is automatic.

Plan and actual are always separate. `plannedNetMinutes` means unioned planned working intervals minus unioned fixed breaks, split across actual company-local dates. `actualUsage` is the current C3A canonical-time reference under its reported policy and counted statuses; the API never adds the two. Planned OT and PH payment are not inferred. Source conflicts or inaccessible dependencies give null/unknown or a rejected read, never a fabricated zero. A hard constraint depending on an unknown window blocks a valid suggestion.

All minute/overlap/rest calculations use `local_clock_minutes`, matching C2. They do not certify UTC elapsed rest or legal compliance. Profiles explicitly set minimum rest, optional maximum consecutive actual calendar workdays, optional day/week/month net limits and the week start. `null` explicitly disables an optional limit; there are no legal defaults.

Operating bounds: 31 days, 100 fixed candidates, 200 demands, 1000 expanded slots, 8 required skills per demand, 100000 search nodes, 2000000 static domain checks; page size 50; literal search up to 160 UTF-8 bytes. These are implementation limits to be measured on SQLite and local D1, not a production CPU guarantee. API dates use 2000–2199, as adjacent HR modules do. A shift's actual occupied span and every configured rest/consecutive/period window extend source capture beyond the requested horizon when needed.

`feasible` means complete and independently validated, not optimal. `infeasible` requires exhaustive proof under the fixed problem. `search_exhausted` means the bound was reached and cannot be published. An empty or invalid problem cannot produce a fake success.

## Endpoint and reads

`GET /api/hr/roster-planning?companyId=...&view=...`. Responses follow the existing `{code,message,data}` HR envelope. GET is read-only. All identity and scope checks use current server membership; cached client flags never grant permission.

| view           | Parameters beyond companyId/view                                | data                                                                                                               |
| -------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| configuration  | none                                                            | PlanningConfiguration                                                                                              |
| skills         | page, pageSize, search?, status? active/inactive                | PlanningPage<PlanningSkill>, manager only                                                                          |
| qualifications | personId?, skillId?, status? active/revoked, page, pageSize     | PlanningPage<PlanningQualification>, manager only                                                                  |
| profiles       | status? draft/published, page, pageSize                         | PlanningPage<PlanningProfile>, manager only                                                                        |
| profile        | id                                                              | PlanningProfile, manager only                                                                                      |
| candidates     | startOn, endOn, search?, page, pageSize                         | PlanningPage<PlanningCandidate>, manager only; active company people, eligibility evaluated per demand later       |
| sites          | search?, page, pageSize                                         | PlanningPage<PlanningSite>, manager only                                                                           |
| shifts         | startOn, endOn, search?, page, pageSize                         | PlanningPage<PlanningShift>, exact published versions, manager only                                                |
| runs           | status?, page, pageSize                                         | PlanningPage<PlanningRunSummary>, manager only; sourceCurrent=null and action capabilities require exact detail    |
| run            | id                                                              | PlanningRun, manager only; full bounded frozen candidate set and demands                                           |
| choices        | id (run ID), page, pageSize                                     | PlanningPage<PlanningChoice>, manager only                                                                         |
| forecast       | startOn, endOn, personId? (defaults to own binding), profileId? | PlanningForecast; own or full authorized dated scope; profileId manager only, otherwise no manager profile detail  |
| publishedRuns  | personId? (defaults own), startOn, endOn, page, pageSize        | PlanningPage<PlanningPublishedRunSummary>, only this person's authorized summaries; exact detail supplies forecast |
| runForecast    | id, personId                                                    | PlanningForecast from the generated suggestion; manager only                                                       |
| publishedRun   | id, personId? (defaults own)                                    | PlanningPublishedRun; exact saved period and full required scope, no default current-month filter                  |
| receipt        | requestKey                                                      | PlanningMutationResult; absent=404, revoked access=403; 404 is not proof an unknown in-flight write failed         |

Employee/foreman published projections contain only that person's choices and safe forecast. They omit the candidate matrix, qualifications, manager notes, review reasons and other people's demand failures. A supervisor must have the full required date/site scope; other-site detail is not returned. Actual reference is `withheld` if its complete contributor authorization cannot be established, even when some planned rows are readable. `not_configured` is distinct from a zero actual amount. No finance privilege is inferred from `time.read`.

Published choice `currentLifecycle` and `currentlySelected` report current source state without rewriting the saved suggestion. The published **planned** forecast is a saved snapshot; `sourceCurrent` independently compares the adopted planned sources, including the run's own publication. `actualUsage` is always a separate current read, with `observedAt`, even beside a saved planned forecast. New actual time does not itself invalidate the saved planned result. Current forecast has `snapshot=false`. Existing C2 `scheduled|unassigned|conflict|outside_scope` and `manual_simulation|attendance_evidence` meanings are unchanged.

The requested daily range and every occupied overnight site/date must be fully authorized. Surrounding weekly/monthly forecast windows may extend beyond that range: when their complete source scope is unavailable, those windows return `complete=false` and null quantities. They are not represented as zero or as complete aggregates. Full published list authorization uses the same saved dates/sites before COUNT/OFFSET; a user does not gain access through another site on the following day.

The same additional site/date proof applies when a C3C source is reopened through existing C2 day/source, scheduling month/assignment, and saved-history entry points. A `planningRunId` source must be readable for its own `plannedSiteId` over the entire occupied span; a different authorized worksite cannot substitute. Read lists filter before counting, while exact inaccessible sources return 404 or the existing outside-scope day state. Legacy sources without planning provenance retain their prior person/date semantics. Saved JSON is not rewritten to insert current metadata.

Published projections may include `profileReference`, a frozen safe version/name/constraint definition with no manager applicability note. `PlanningRun.demandLabels` is a manager-only display lookup for exact selected IDs and is not part of input or fingerprints.

## Commands

`POST /api/hr/roster-planning` body `{companyId,action,data}`. Requires normal authenticated write/CSRF handling and `schedule.manage`. Every mutation has an 8–120 character `idempotencyKey`; exact retransmission returns the original receipt, different payload conflicts. All existing versions are explicit. `PlanningCommand` is the authoritative typed field union.

| action               | data                                                                              |
| -------------------- | --------------------------------------------------------------------------------- |
| skill.save           | id?, version?, code, name, status active/inactive, idempotencyKey                 |
| qualification.save   | id?, version?, personId, skillId, startOn, endOn nullable, reason, idempotencyKey |
| qualification.revoke | id, version, reason, idempotencyKey                                               |
| profile.save         | id?, version?, name, definition, idempotencyKey                                   |
| profile.publish      | id, version, expectedLatestPublishedId nullable, idempotencyKey                   |
| run.create           | name, startOn, endOn, profileId, selection, demands, reason, idempotencyKey       |
| run.update           | id, version, optional name/profileId/demands/reason, idempotencyKey               |
| run.generate         | id, version, idempotencyKey                                                       |
| run.review           | id, version, manifestHash, reason, idempotencyKey                                 |
| run.publish          | id, version, manifestHash, idempotencyKey                                         |
| run.cancel           | id, version, reason, idempotencyKey                                               |

`selection` is the existing explicit or all_matching shape. All matching selection is captured server-side across pages and rejects over 100 rather than truncating. Captured person IDs and range are immutable; a changed candidate selection or range requires a new run. Per-demand site/qualification/leave eligibility is recalculated at generation and guarded on publication.

Draft profile save updates CAS; saving a published ID copies a new draft revision of the same chain. Published definitions are immutable. Publishing verifies the exact latest-published chain ID. Runs retain their explicit profile revision; publishing another profile does not silently change old run intent.

Run states: draft → generated → reviewed → published; cancelled is an unpublished terminal state. Generated can have a failed solver outcome, but only feasible/current/full validation enables review. Updating an unpublished generated/reviewed run clears its result/review and stages; the next explicit generate obtains a new result. Review can be performed by the same HR who generated the suggestion; it is an explicit decision, not an inferred original requirement for a second approver. Publish rechecks all sources and independently validates. None of generation/review creates attendance or payroll.

All successful mutations return `PlanningMutationResult` with the new row version. Business generation failure is a persisted outcome with exact issues, not HTTP success meaning a valid schedule. HTTP 400/403/404/409 validation failures do not commit a successful mutation. Network/5xx after an unknown write requires unchanged-body/key retry; never reconstruct from current form fields.

Failed suggestions expose manager-only stable constraint diagnostics: `inactive_person`, `site_unavailable`, `skill_unavailable`, `unavailable_day`, `unknown_context`, `approved_leave`, `fixed_duty_mismatch`, `person_day_occupied`, `overlapping_duty`, `minimum_rest`, `consecutive_days`, `day_limit`, `week_limit`, and `month_limit`. A demand-specific issue includes its exact demand ID; search-wide rejection reasons have no invented person or demand association. The API localizes their safe messages to English or Chinese. Rejected search choices are diagnostic evidence, not distinct employee counts or a minimal unsatisfiable core. `search_exhausted` remains explicitly different from proven `infeasible`. Employee/foreman forecasts and published projections do not expose candidate rejection details.

## C2 bridge and storage

Four new real entities: skill, dated person qualification, versioned planning profile, planning run with bounded immutable problem/source/result JSON. Nullable `originPlanningRunId` on C2 plan and `plannedSiteId` plus server-owned slot provenance on item preserve true provenance without historical backfill. Migration `0010_roster_planning.sql` contains 13 additive statements. Root reviewed and applied it to the backed-up local development database for candidate testing: all 103 existing tables retained their original-column contents, the three new columns were null, the four new tables were initially empty, and foreign-key/integrity checks passed. This is local migration evidence, not production deployment.

`prepareRosterPublication` extracts C2's existing validation/guard/build steps. Planning publication writes run review consumption, C2 plan and items, real assignments, day CAS, audit and receipt in one SQLite/D1 atomic batch. A last-item failure leaves no partial schedule. Ordinary C2 edit/preview/publish/cancel rejects planning-owned staged plans; there is no bypass around planning review. Published withdrawal uses normal C2 protections, retains provenance and never rewrites the old published run snapshot.

Source guards cover complete sets, not only known-row versions: active identity, skills/date qualifications, dated site assignments, leave/segments, the effective company-local timezone, published shift definitions, all selected and shadowed roster candidates, locks, historical protections and rest/period boundary schedules. Public holidays do not cancel explicit planned duties or imply pay classification. Actual usage is never stored inside this planned source snapshot. Semantic fingerprints omit display-only names/current-version labels; CAS still checks active authorization and source-set changes. No solver operation writes C3A day revisions or consumes actual-limit exceptions.

## Ownership and acceptance state

Root owns pure kernel contract/search/forecast and independent oracle/integration tests. Backend owns client DTO/schema/service/API/C2 bridge and SQLite/D1 service tests. Web owns management UI and messages. Android owns authorized published/current read views. Runtime acceptance and capacity evidence will be appended after implementation; this document is not evidence of passing tests.
