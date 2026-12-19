# Roster leave balances and entitlements: isolated verification

2026-11-02. These checks used synthetic identities and data, an isolated SQLite database, the local Vite HTTP service and a dedicated API 26 emulator. The test-only roster gate was enabled. Production access remains disabled; no production database or previously rejected browser action was used.

- Android: the real local service returned a roster legacy balance and a roster minute entitlement account. An API 26 instrumentation run passed 1/1 after the synthetic legacy transfer: the old balance showed zero without a fixed-day conversion, the minute account showed 1,800, and the user opened its roster lot and ledger. Earlier, before transfer, the same setup showed 900 minutes. A first and second instrument attempt failed because the test tried to scroll directly to a not-yet-composed lazy-list item; their logs remain in the ignored local fixture directory. The passing APK was built from the checked source without diagnostic logging.
- Android local unit tests passed: 43 entitlement/revocation contract tests, 2 roster balance format tests and 2 inbox format tests. These include nested account/lot representation matching, old fixed-format behavior, identity/year checks, and a synthetic unknown-outcome accrual recovery retaining the original format and key. The real Android instrumentation above did not press an accrual button.
- Local real HTTP with separate synthetic actors: configuration, accounts, account, lots, ledger and cycles returned 200 with v2; grant preview/confirmation and reversal, monthly accrual, maintenance and legacy transfer were exercised. Grant, reversal and accrual replay retained the same result; corresponding receipts were readable. Employee attempts to grant or reverse were rejected with 403 and an old-format roster accrual was rejected with 409. Maintenance and legacy transfer returned receipts after successful writes. These are HTTP/service checks, not browser interaction tests.
- The actual Web API client read a roster account and lots and requested a maintenance preview through the local service, carrying v2; the old-format account read returned 409. Web representation/recovery and balance negotiation tests passed, and the workspace now binds capability and queries to user, company and session. The browser forms, all locale layouts, all production roles and a response racing a tenant switch were not exercised in a real browser.
- Test schema: an isolated candidate copy relaxed the two 0050 roster checks only for this synthetic database; actual 0051/0052/0053 trigger sets and 0053 indexes were installed. It is not a production migration or evidence that deployment should be enabled.

Artifact hashes (SHA-256):

- Android app APK: `631331C95ABFEB336455B3068FFA9828DE276DCD220061C70D1B41D055B244FA`.
- Android instrumentation APK: `91647EBAB61DE1CBF08CAEC34D23347CDEAC62798D149238698F4EEF58BE4606`.
- Service `capabilities.ts`: `EDB60411AEF90EC7BBC6EF86C95D519D788D543D017479994BA767B214B1558B`.
- Service entitlement `reads.ts`: `C961D321E2929BF04DA39ABE927F2717D85952F2C7F53534FEBEA7F05AFEBAF7`.
- Service roster gate: `B63EC3F89E033766CD1CCF64EB4A6B3137DAD17888FAD1F1C338A7F7E3EA9D4E`.

Reviewed, shareable runner/status summaries contain only synthetic labels and status counts, no account IDs, credentials or tokens:

- [Android runner output](evidence/roster-balance-android-pass.log.txt): `527A944979A70ED13E91E88AC31476A06343D6EEA7F2FA417E102732E9A47004`.
- [HTTP grant, maintenance and transfer](evidence/roster-entitlement-http.json): `B820BCF59CCB9FC581A998899409CCBDA97365BAE13F2758C004D792E3EC6F07`.
- [HTTP role isolation, reversal and accrual](evidence/roster-entitlement-http-extra.json): `AF2226F37107B357B03B17C5F5A2024C892ACAFADF805EBA5593E474773B6213`.
- [Web API client over HTTP](evidence/roster-entitlement-web-client-http.json): `2BB3F5DE18048FB6319AD8494B833BB872A552190B4257A9712CF3F996E127F8`.

These files summarize results, not independent recordings of each operation. The test scripts, screenshots, fixture DB and private synthetic login material are local only under the ignored `work/business-journey-20261029/roster-leave-e2e-android/`. The dedicated emulator and service were stopped; TCP port 3471 was checked closed.

Legacy adjustment recovery: isolated SQLite HTTP tests confirmed that retrying a lost response with the original idempotency key changes the balance only once; employee access was rejected and cross-tenant access returned 404. Client recovery and service authorization tests passed. Unresolved requests and reasons remain unencrypted in the current tab sessionStorage, bound to user, tenant and session; current permission is rechecked. Closing the tab, clearing storage or switching tabs can defeat this local recovery. Browser interaction was not tested.

The subsequent adjustment receipt endpoint returns only the adjustment result ID to its original actor after fresh entitlement permission and company membership checks. SQLite and local D1 tests exercised service and real HTTP responses, employee and other-manager denial, cross-tenant denial, missing keys, no-store, and a lost response followed by an unchanged replay; each backend passed two targeted tests. See [SQLite output](evidence/adjustment-receipt-sqlite.log.txt) and [D1 output](evidence/adjustment-receipt-d1.log.txt). This does not recover a lost key after tab storage is cleared, and the browser button itself has not been exercised.
