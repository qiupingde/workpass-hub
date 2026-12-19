# C3E Web recovery infrastructure

This isolated QA setup forwards the Web agent's native browser requests. It does not originate observance confirmations or alter their headers, Origin, Cookie, CSRF data or body. The application is the real local production candidate 1 at port 3158. This is not a production deployment test.

The only target is company `cc3f5684-6a13-4184-ae6d-daecd65ff939`, action `observance.confirm`, draft `0122f099-493d-4be1-a18f-b46034293e13` (2027-01-18 → 2027-01-20). The proxy listens only on `127.0.0.1:3119` and accepts `localhost:3119` or `127.0.0.1:3119`. Use the browser's original hostname to preserve its local session. Relative navigation remains unchanged; absolute redirects back to the exact upstream local origin are rewritten to the QA origin. The Web agent controls the browser using its native browser tools; no browser interaction is simulated by this helper.

## Controls

- `node work/m2c3e/web-recovery/proxy.cjs`: start unarmed; refuses pre-existing arm files.
- `node work/m2c3e/web-recovery/control.mjs confirm`: enable one successful confirmation-response body truncation, valid for five minutes.
- `node work/m2c3e/web-recovery/control.mjs receipt-network`: enable one successful exact captured-key receipt body truncation. A genuine authorization error passes through intact.
- `node work/m2c3e/web-recovery/membership-control.mjs status`: read-only current exact HR membership check.
- `node work/m2c3e/web-recovery/membership-control.mjs session`: validate active HR and admin identities, wait unarmed for stage markers, pause only on explicit stage signal, then restore in `finally`. Waiting for the initial signal is limited to ten minutes; the paused phase is limited to five minutes.
- `node work/m2c3e/web-recovery/membership-arm.mjs pause` / `restore`: signal the existing control process. Only the exact synthetic HR membership is changed. Each command's payload and current-version CAS are durably journaled before transmission; an unknown result is resolved against the exact expected version instead of inventing another request.
- `python work/m2c3e/web-recovery/verify.py final`: read-only transport/database proof after the complete UI sequence. Uses SQLite `mode=ro`, `query_only=ON`, and one read transaction.

The proxy forwards the real upstream successful response headers and one body byte while retaining the original full Content-Length. This creates a response-body read failure after the server has committed, rather than a pre-commit rejection. Successful response faults are once-only. Raw request keys exist only in proxy RAM; NDJSON logs contain hashes and safe response status. The membership private journal contains the controlled member command but no session cookies. The original fixture file is read for credentials and is never rewritten.

## Evidence boundaries

`before.json` freezes the draft version, two affected day revisions, and canonical-time row hash before confirmation. `final.json` will require one receipt, one confirmation audit, one component election, exactly one increment per affected day, identical original/replay body/key/result hashes, a real 403 response, and restored active HR membership. Native UI screenshots and accessible text are owned by the Web agent; transport evidence alone does not prove visible UI behavior.

The auxiliary read-only verifier initially named the existing `ot_minutes` column incorrectly as `overtime_minutes`; SQLite rejected that SELECT before any write (the connection was read-only). The column was corrected and the pre-confirmation baseline then succeeded. No runtime or test files were changed for this QA setup.

## Completed result

The complete native-browser chain passed: confirmation committed then its response body was truncated; the same-key successful receipt body was truncated; exact HR membership was paused (version 1 → 2); the real receipt endpoint returned 403 and the browser hid private contents even after reload; membership was restored (version 2 → 3); reload restored the original unknown-request envelope; an unchanged POST replay returned the original confirmation result.

Both POSTs have identical key, body and result hashes. Read-only database verification found exactly one confirmation receipt, one confirmation audit and one component election. Each affected day revision increased once. The relevant canonical time rows are unchanged. The same HR membership is active at version 3, with its original role and null person binding. Only the verified QA proxy PID 94396 listening on 3119 was stopped after the Web agent returned to 3158; the membership controller PID 95472 exited normally. No original application server was stopped.

The verifier's result metadata now separates `status: passed` from `recordStatus: confirmed`; this does not change business assertions. `verify-before.py.txt` retains the exact source used for the baseline, while `verify.py.txt` is the final verifier. The separate Web screenshots/accessible-text records are 22–27 in the Web agent's evidence.

Keep `membership-private.json` private. Archive executed scripts as `.cjs.txt` / `.mjs.txt` / `.py.txt` so formatter hooks cannot alter historical bytes. Copy only hash-safe logs and results into final public evidence after coordination with root; never publish the private fixture or membership request journal.
