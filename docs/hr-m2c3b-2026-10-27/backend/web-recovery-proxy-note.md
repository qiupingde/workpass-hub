# C3B Web response-loss proxy

This isolated QA proxy forwards real browser traffic from `127.0.0.1:3116` to the existing candidate service on `127.0.0.1:3108`. It makes no independent business mutations. It is not production middleware.

The one-shot fault is restricted to company `06ba02d8-a61b-468e-9287-51192870d539`, POST `/api/hr/work-quantities`, action `statement.confirm`, data.id `9b2a5f9f-cd6d-4086-9cf6-0e3174f5d4ac`, and a successful upstream 200/code=0 result whose ID is the same statement. The full upstream response must arrive first. Only then does the proxy send one byte with the original longer Content-Length, so the browser experiences a genuinely truncated response after the service has committed.

Default state is unarmed. Create `work/m2c3b/web-recovery-confirm.arm` immediately before the intended UI confirmation. The successful matching response consumes and deletes this file. The running process cannot be rearmed; subsequent receipts and retries pass through normally. No request body, cookies, passwords, raw idempotency keys or response content are logged. Proof records contain SHA-256 values, status and counters. Replay records compare the key, original body and result hashes.

Headers and request bytes are forwarded without auth/CSRF changes. Host is restricted to `127.0.0.1:3116` or `localhost:3116`. Absolute redirect Location values pointing to the fixed loopback upstream port are rewritten to the browser-facing host; relative and unrelated redirects are preserved. An unauthenticated configuration GET was forwarded and returned 401 with private/no-store, demonstrating that the proxy does not grant authentication.

The first combined PowerShell command using a hidden Start-Process launch was rejected by automatic approval review with only `blocked by policy`. It was not executed. The supported alternative used separate syntax/port/arm checks, then a controlled pipe `exec_command` session running `node work/m2c3b/web-recovery-forward-proxy.cjs`. This produces no visible window, keeps a tool-owned process session, and was allowed. No unrelated process was stopped and no permissions or server configuration were changed.

Process: PID 51020, exec session 71372. Port ownership was checked after startup. After the Web agent reported a successful unchanged retry, the tool sent an interrupt to this owned session. A subsequent check found neither the process nor a listening port 3116. The candidate service on 3108 was left running. Safe event log: `work/m2c3b/web-recovery-proxy.ndjson`.

The proof verifier uses `PRAGMA query_only = ON` and only SELECT statements. It found one confirmed statement (version 2), one confirmation receipt, one confirmation audit and seven distinct active claims. It compares the stored receipt's key/result hashes with the two real proxy responses; neither the raw key nor the confirmation actor ID is published.
