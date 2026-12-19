# Task G local acceptance — 2026-10-28

The company-domain implementation is ready for the shared integration batch. This is not a full HR product completion or production launch report.

## Implemented

- Existing `hrCompany.id` tenancy; no parallel tenant model. Domain schema and additive SQLite/D1 migration `0019_hr_tenant_domains.sql`.
- Public hostname/IDN normalization, active global uniqueness, bounded domain count, expiring DNS TXT challenges and verification validity, throttled fixed-resolver checks, enable/disable/soft remove, optimistic concurrency and persistent audit.
- Validated host request scope, exact company matching, active membership, in-flight domain/permission guards, filtered company directory and company lists. Private attachment and payroll entry points remain behind company context.
- Request-bound Better Auth base URL, exact Origin/callback checks, host-only Secure cookies with domain-specific signatures, independent logout, central-only global account recovery/registration. Employee login retains configured verification rules. Initial password changes select the bound company's employee row and guard current authorization before writing.
- Web domain settings, verification instructions/copy, status/expiry/errors, confirmations and audit. Shared sign-in company-binding hook and C integration instructions. Android retains its central service and does not consume arbitrary tenant URLs.
- Sealed ingress on every custom-domain request, including requests without forwarded headers. This addresses the installed Node adapter accepting absolute-form HTTPS targets on plaintext sockets. Exact central origins remain available.

## Tests and actual browser evidence

| Evidence                                   | Result                     | Scope                                                                                                                                                                                                                                                |
| ------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/hr-tenant-domains-service.test.ts`  | 13/13 pass                 | Fresh isolated database, backup before migration, uniqueness, expiry, permission/verification races, self-host verification, tombstone/audit, fixed DNS transport/parser                                                                             |
| `tests/hr-tenant-domains-request.test.ts`  | 22/22 pass                 | Real Better Auth handlers/cookies, two companies and same employee numbers, membership/company mismatch, callbacks, reset restrictions, native central login, installed srvx request conversion, private-file handlers, dual-company password change |
| Existing `tests/hr-employee-login.test.ts` | 12/12 pass                 | Existing identity issuance, employee login, initial password, throttling and password-reset/sign-in concurrency                                                                                                                                      |
| Chrome local component/API harness         | Passed recorded operations | Add → pending → real TXT missing response → rotate → soft remove; enable/disable seeded fixture; company switching; light/dark UI; seven persisted audit events                                                                                      |

All 47 automated test cases passed without skips. Security tests explicitly opt into English-only resolution of absent locale imports while A authors the six new catalogs; no product dictionary was modified. This is not eight-language acceptance. Request tests are in-process; the browser harness uses a real local HTTP server with real component/API/auth and a separate synthetic SQLite database. It reuses frozen CSS and aliases only translation/runtime modules for English. It is not the final shared application build. Seeded “verified” fixture domains do not establish DNS ownership or TLS.

Reproducible commands, logs and source hashes are published in `work/mobile-i18n/tenant-domains-request-evidence.json`, `work/tenant-domain-tests/evidence-service.json`, `work/mobile-i18n/tenant-domains-service-tests-final.txt`, `work/mobile-i18n/tenant-domains-existing-login-regression.txt`, `work/mobile-i18n/tenant-domains-ui-evidence.json`, and `work/tenant-domain-ui-qa/bundle-manifest.json`. G production type diagnostics and pending generated-route diagnostics are recorded separately. No final shared build was run by G.

Screenshots in `docs/tenant-domains/evidence/` show the real English-only local browser with an explicit fixture banner:

- `domain-dns-missing.jpg`: actual missing TXT message and disabled Enable action.
- `domain-company-b-isolation-dark.jpg`: company B's empty list while A retains its own domains.
- `domain-persistent-audit.jpg`: add, verification failure, rotation, removal, enable and disable events.

## Remaining integration and external acceptance

A owns 79 UI keys and 26 API error keys across eight catalogs. C owns final shared navigation and employee sign-in/recovery UI integration. H owns the effective context/role policy integration, already consumed by these tests. D owns route generation, full shared build, service, migration integration, final combined regressions and commits. `work/mobile-i18n/tenant-domains-contract.json` and `task-G-status.json` carry readiness and ownership, including G's narrow password-change-function edit in the shared employee-login file.

Public DNS TXT success, customer hostname routing, trusted production ingress, valid TLS/certificate renewal, provider OAuth callbacks and email delivery remain unverified. See [DEPLOYMENT.md](DEPLOYMENT.md) for the concrete connection procedure and acceptance list. No production or original user database was changed, and G did not commit or push.

## D repair addendum — 2026-10-28 UTC

After G handed its candidate to D, independent review reproduced two remaining cases: an expired unverified hostname could remain reserved indefinitely, and central password change selected an inactive first employee relationship even after successful login to another active company. The earlier 47-case evidence above is preserved as the original G snapshot.

D added atomic expiry reclamation for never-verified reservations, measured from original creation so challenge rotation cannot renew the deadline. Current or historically verified ownership remains protected, including disabled domains and proof rotation. Reclamation creates a fresh row and challenge, records a system expiry removal in the former company's audit, and preserves version guards against in-flight DNS results. Claimant failures roll back the release.

Password change now accepts an optional, strictly bounded `companyId`, validates active current-user membership/person/login eligibility, and preserves custom-host authority. Existing central calls with a unique eligible relationship remain supported. Ambiguous calls without a selector fail rather than select another company. B/C must pass the company returned by employee sign-in for multi-company accounts; D published that caller handoff. No additional auth cookie, database schema or session state was added. `.env.example` now includes the blank server-only `TENANT_PROXY_SECRET` placeholder and exact-origin guidance.

The repair's isolated suites passed 19/19 domain service cases, 25/25 request/auth cases and 12/12 existing employee-login cases: 56 passed, none skipped. They cover reservation rotation/expiry, historical ownership, stale DNS completion, competing reclamation and failure rollback, plus central unique/explicit/ambiguous password selection and custom-host mismatch. Fresh counts, all attempts, source hashes and static-check results are recorded in `work/mobile-i18n/d-domains-repair-report.json`; the pre-edit review remains in `work/mobile-i18n/d-domains-final-candidate-review.json`. Auth suites retain the explicit test-only English fallback for absent locale imports. This addendum does not claim final eight-language application, B/C caller, production DNS/TLS or shared runtime acceptance.
