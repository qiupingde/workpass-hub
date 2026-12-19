# Company domains — deployment and acceptance

This feature extends the existing `hrCompany.id` tenant boundary. Adding a domain does not create a company, grant membership, provision DNS, issue a TLS certificate, or register OAuth callbacks. The current HR schema and the supplied migration target SQLite/D1. PostgreSQL/MySQL deployment is not covered by this delivery.

## Application lifecycle

1. From the central application, a company administrator opens **Company domains** (`/hr/domains`). `company.domains.manage` is required and is granted only to the administrator baseline. Effective permissions are checked again before writes.
2. Add a public hostname without a URL scheme, port or path. IDN names become lower-case ASCII. A hostname has one nonremoved claim. A never-verified reservation lasts at most 24 hours from its original creation; rotating its TXT challenge does not extend that reservation. After the deadline, another add can atomically retire that unproved claim and create a fresh pending challenge. There are at most 20 nonremoved domains per company.
3. Add the displayed TXT name and value at the authoritative DNS provider. A challenge expires after 24 hours. Checks are limited to one per domain per 30 seconds. The server queries the fixed Cloudflare DNS-over-HTTPS resolver with an eight-second timeout and bounded response size; it never fetches the supplied hostname.
4. Select **Check DNS**. Exact TXT possession grants an ownership verification valid for 30 days. Failure is visible and audited. A missing record invalidates prior ownership; a resolver outage does not fabricate a successful verification. Concurrent removal, disabling, rotation or permission revocation prevents an old lookup from committing.
5. Provision the hostname and valid HTTPS certificate at the ingress, then enable it in the application. Application enablement means the application accepts a verified hostname; it does not assert TLS provisioning.
6. The domain resolves to one company at every request. Company search, workspace company choices and employee-number login stay in that company. Membership remains necessary. Central entry supports authorized company switching. The Android app continues its configured central server and does not follow tenant URLs.
7. Before verification expires, use the central entry to rotate the challenge and verify again. Rotation deliberately revokes request eligibility and returns the hostname to pending while retaining its established reservation, so plan a maintenance window. Disabling immediately prevents subsequent requests. Removing retains a tombstone and audit record; readding requires a new challenge and creates a new authentication boundary.

Previously verified ownership is protected from automatic reservation reclamation, including disabled domains, expired verification and a subsequent rotation or failed DNS recheck. Domain audit history records that proof and must be retained. Never-verified expiry release is audited as the existing Remove action with the `challenge_expired` reason and system actor; the new claimant receives only its own new claim. Row/version guards prevent stale DNS work from reviving the retired row, and a failed new claim rolls the release back.

## Integrator checklist

- Back up the isolated validation database before applying `migrations/d1/0019_hr_tenant_domains.sql`. Migration integration is owned by Task D. The runtime exports `hr-tenant-domains-schema`; H's permission/organization migrations must accompany the shared context changes. Do not run `db:push` against a user's database.
- Set exact public central origins in `VITE_APP_URL`, `AUTH_URL`, and, only where needed, comma-separated `AUTH_TRUSTED_ORIGINS`. `BETTER_AUTH_TRUSTED_ORIGINS`, if present, must also contain exact origins. Wildcards, suffix rules, paths, credentials, query strings and fragments are rejected. Do not add company hostnames to the central origins: that would explicitly designate them as central entry points.
- Local integration preserves the existing exact `http://127.0.0.1:3108` and `http://127.0.0.1:3318` origins when configured. No automatic localhost-wide or port-wide trust is granted.
- Import and use the G request wrapper in `src/server.ts`. H integrates `assertTenantCompany` into `getContext`, filters `getCompanies`, calls `assertCentralTenantEntry` in both company creation paths, and includes `tenantDomainGuardPredicate` in `permissionGuard` for in-flight revocation protection.
- C integrates the sign-in binding hook and navigation according to `work/mobile-i18n/tenant-domains-ui-wiring.md`. A merges the UI and API message deltas. D generates routes and performs the final shared application build. Source-level readiness does not replace those steps.

## Trusted TLS ingress

The application does not treat `Forwarded`, `X-Forwarded-Host`, or `X-Forwarded-Proto` as an independent tenant authority. `Host` must match the request URL. The installed Node `srvx` adapter derives URL protocol from `X-Forwarded-Proto` before application code runs. It can also accept an absolute-form HTTPS request target on a plaintext socket. Therefore every custom-domain request requires a sealed ingress, even when forwarding headers are absent:

- Generate a private random value of at least 32 characters as server-only `TENANT_PROXY_SECRET` and configure the same value in the trusted proxy's `X-Workpass-Proxy-Key` header.
- Strip incoming client proxy headers; overwrite them using the TLS listener's trusted information. Preserve the exact public Host. Use HTTPS on the public listener; the internal backend must be loopback/private and inaccessible to clients.
- Never expose the secret in public environment variables, logs, screenshots, browser JavaScript or a repository. Rotate the ingress and application settings together.
- For directly hosted HTTPS or Worker deployments, add a trusted edge/fronting adapter that validates its own TLS transport and overwrites the private ingress header before reaching this application. The generic Web Request boundary intentionally cannot opt out of sealing. A plain HTTP Node request cannot become an accepted custom domain via forged `X-Forwarded-Proto`, `:scheme`, or an absolute-form request target.

Example Nginx location, inside an existing exact-host HTTPS virtual server with its valid certificate (placeholders must be supplied by the operator):

```nginx
location / {
    proxy_pass http://127.0.0.1:3318;
    proxy_set_header Host $host;
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Workpass-Proxy-Key "REPLACE_WITH_PRIVATE_INGRESS_SECRET";
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

Use a default virtual server that rejects unknown hosts, and route only domains whose DNS and TLS you have provisioned. Do not allow arbitrary customer `Host` values to select a generic TLS certificate. The example is configuration guidance, not a deployed ingress. Nginx header behavior is documented in the [official proxy module reference](https://nginx.org/en/docs/http/ngx_http_proxy_module.html).

For Cloudflare, domains in an operator-owned zone can use [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Arbitrary customer domains require a deliberate [Cloudflare for SaaS hostname/origin configuration](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/worker-as-origin/). No provider resources or certificates are created by this feature. The supplied repository currently has no active Wrangler configuration to validate; Worker deployment remains an external integration step.

## Authentication boundary

The installed Better Auth version is 1.7.7. The implementation uses an explicit static base URL for each validated request and bypasses the previous process-wide auth instance for scoped requests. This avoids a stale host list or cross-request base URL. Custom domains get separate cookie names and signing keys derived from the private auth secret and domain identity. Cookies are Secure, HttpOnly, SameSite=Lax, path `/`, and host-only. Cross-subdomain cookie sharing is disabled. No cross-domain SSO is promised.

Origin and callback checks remain enabled in test and production. The application enforces the narrower exact request origin even when Better Auth merges its extra environment origins. Protocol-relative, cross-domain, credential-bearing and malformed callback targets are rejected. Social sign-in callbacks stay on the selected domain and require provider-side setup and separate acceptance. Account registration, email verification/change and password recovery are central-entry-only because the underlying recovery tokens and email identity are global resources. The employee sign-in wrapper reloads persisted authentication settings so existing non-HR-managed accounts retain their email-verification requirement. Existing employee-number/password login does not need an OAuth provider.

`POST /api/hr/mobile/change-password` accepts an optional `companyId` (1–100 characters) alongside the existing password fields. Web and Android callers should pass the company returned by employee sign-in. A custom host remains authoritative and rejects a conflicting selector. Central requests validate the selected company against the current user's active employee relationship. Older calls without a selector work when exactly one eligible relationship exists; ambiguous multi-company calls are rejected instead of silently switching companies. No additional cookie or session state is introduced. Current password verification, global same-user credential/session invalidation and atomic authorization checks remain in place.

See Better Auth's [options](https://better-auth.com/docs/reference/options), [cookies](https://better-auth.com/docs/concepts/cookies), and [security reference](https://better-auth.com/docs/reference/security). The implementation also checks the installed source; it does not assume a function-valued `baseURL` API.

## Required external acceptance

No real customer domain, DNS ownership, production certificate, provider callback, or production request has been verified by this task. Before release, record evidence for:

- Actual public TXT creation, propagation, failed/expired challenge and successful ownership check on an authorized domain.
- Exact hostname routing, certificate chain and renewal, HTTP-to-HTTPS behavior, unknown hostname rejection and forged forwarding header rejection at the actual ingress.
- Browser login on two domains with the same employee number but different companies; each resolves the correct employee. Own API/attachment/payslip succeeds, cross-company ID fails. Central authorized company switching still works.
- Browser Cookie attributes, logout, new tab/session isolation, blocked foreign Origin/callback, password-change flow and membership revocation.
- Domain disable/remove while a request or verification is in flight, then readd with a fresh TXT record. Original company/personnel/payroll data remains intact.
- The final shared Web build, navigation, actual sign-in company lock, eight languages, and B's fixed-central Android regression against the same integrated release.

Local tests use synthetic data in backed-up isolated databases. They prove the application boundary and transaction behavior, not ownership of the synthetic hostnames or public TLS availability.
