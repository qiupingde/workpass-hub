# C3B backend manual security review

Reviewed against `.claude/skills/security-scan/SKILL.md` and `references/checklist.md`, after AGENTS.md and the module workflow. This is the backend manual layer; the root task runs the deterministic worktree/staged scanners and release gate. It is not a claim that automated scanning, HTTP, Android or the full Web diff was independently exercised here.

| Severity                  | Location    | Finding                                                               | Disposition                                                      |
| ------------------------- | ----------- | --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| None remaining identified | Files below | No reachable HIGH or MEDIUM issue found in the reviewed backend paths | Final service scope/CAS/claims cases pass on SQLite and local D1 |

## Traced boundaries

- The route obtains a real session and company context, uses the existing write-CSRF check, allows an explicit action enum and strict command schemas, bounds request bytes and returns private/no-store responses. GET does not persist evaluations, claims or receipts. SQL values and JSON payloads are bound; no user-controlled SQL identifiers, shell commands, filesystem paths or external URLs are introduced.
- Manager writes require current company permissions. Employee history requires current binding plus a prior confirmation; foreman reads require the complete frozen date/site scope, including overnight days and corrected/raw scopes. Counts and rows use the same SQL predicate. List/detail scope is checked again before return. Exact source links retain the original time/calculation permissions. Finance time/audit rights do not implicitly grant this module or management reasons.
- Published policy bodies and saved statement results stay immutable. Confirmation rechecks the complete captured canonical/linked/evidence/day/selected-policy/leave/calendar/roster source sets with atomic guards, not only application pre-reads. A concurrent source write at the actual batch boundary rolls back status, claims, receipt and audit. Target-self confirmation is prohibited even if another HR prepared the draft.
- Stable claim keys survive policy version and occurrence-unit changes. Stacking conflict checks and exclusive claims share the same atomic confirmation. Replacement releases only its exact predecessor while claiming the new statement in one commit. Cancellation retains history and obeys approved-payroll protection, including a following actual month. Current receipt reads and replays recheck actor, company, action/payload and target scope.
- Public source facts are frozen once. Rates are withheld for non-own supervisors, management reasons and applicability notes/examples are not projected. Saved capability flags are replaced by current read-only capabilities. The new audit sensitivity maps to work-quantity management permission, not generic time-read.
- Count/period/example limits and preview/save byte budgets bound SQL JSON expansion. Temporary claim bindings are checked before a ready preview; actual local-D1 capacity records disclose calls, batches, statements, bindings and value sizes. No new secrets, network providers, uploads or dependencies were added.

## Files manually covered

- `src/modules/hr/work-quantities/access.ts`
- `src/modules/hr/work-quantities/claims.ts`
- `src/modules/hr/work-quantities/index.ts`
- `src/modules/hr/work-quantities/persistence.ts`
- `src/modules/hr/work-quantities/policies.ts`
- `src/modules/hr/work-quantities/preview.ts`
- `src/modules/hr/work-quantities/reads.ts`
- `src/modules/hr/work-quantities/shared.ts`
- `src/modules/hr/work-quantities/source-data.ts`
- `src/modules/hr/work-quantities/source-rich.ts`
- `src/modules/hr/work-quantities/statements.ts`
- `src/config/hr/work-quantities.ts`
- `src/config/db/hr-work-quantity-schema.ts`
- `src/config/db/schema.sqlite.ts`
- `src/config/hr/permissions.ts`
- `src/modules/hr/core/workspace.ts`
- `src/routes/api/hr/work-quantities.ts`
- `src/server/hr/work-quantity-errors.ts`
- `src/server/hr/error-localization.ts`
- `migrations/d1/0009_work_quantities.sql`

Tests reviewed: `tests/hr-work-quantities.test.ts`, `tests/hr-work-quantities-rich-capacity.test.ts`, `tests/helpers/hr-work-quantities-fixture.ts`, `tests/hr-db-push.test.ts`, `tests/hr-work-quantities-capacity.test.ts`. Pure math files are hashed as dependencies in backend-results.json; their independent oracle and detailed mathematical review are root-owned evidence rather than a second claimed audit here.

## Residual limitations

The final read recheck cannot turn an ordinary HTTP response into a database lock lasting through client rendering; every later mutation and exact detail access reauthorizes. Direct out-of-band SQL changes are unsupported and can bypass the application's revision protocol. Old incomplete rich sources are conservatively unavailable instead of inferred. Large inputs within count limits may still exceed the documented shared byte budget and be explicitly blocked. Local workerd proves tested SQL behavior and binding-call budget, not production CPU, all possible traffic/DoS behavior, legal eligibility, payroll correctness or PostgreSQL/MySQL support.

The exact reviewed source and evidence hashes are in [backend-results.json](backend-results.json). No main database, service process or Git commit was changed by this review.
