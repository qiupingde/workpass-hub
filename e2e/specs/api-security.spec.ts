// HTTP-level authorization boundaries of the HR API (/api/hr/*) and the
// platform admin API (/api/admin/*): anonymous callers, cross-company
// access, and role permissions on /api/hr/command.
import { E2E_ORIGIN } from '../support/env';
import { expect, seedSuite, test, type Suite } from '../support/fixtures';
import {
  apiHeaders,
  cookieHeader,
  hrCommand,
} from '../support/platform-helpers';

// Every authenticated handler under src/routes/api/hr (method, path).
// Public by design and excluded: GET login-domain (host binding lookup),
// GET mobile/companies (employee login company search), POST mobile/sign-in.
const HR_ENDPOINTS: [method: 'GET' | 'POST', path: string][] = [
  ['GET', 'advance-approval'],
  ['POST', 'agent'],
  ['GET', 'agent'],
  ['POST', 'agent-file'],
  ['GET', 'attendance'],
  ['POST', 'attendance'],
  ['GET', 'attendance-files'],
  ['POST', 'attendance-files'],
  ['GET', 'bank-exports'],
  ['POST', 'bank-exports'],
  ['GET', 'claim-receipts'],
  ['POST', 'claim-receipts'],
  ['GET', 'claims'],
  ['POST', 'claims'],
  ['POST', 'command'],
  ['GET', 'documents'],
  ['POST', 'documents'],
  ['GET', 'employee-access'],
  ['POST', 'employee-access'],
  ['GET', 'face'],
  ['POST', 'face'],
  ['GET', 'family'],
  ['POST', 'family'],
  ['GET', 'holiday-observances'],
  ['POST', 'holiday-observances'],
  ['GET', 'integrations'],
  ['POST', 'integrations'],
  ['POST', 'ipa/import'],
  ['POST', 'ipa/preview'],
  ['GET', 'leave-attachments'],
  ['POST', 'leave-attachments'],
  ['GET', 'leave-entitlements'],
  ['POST', 'leave-entitlements'],
  ['GET', 'leave-management'],
  ['POST', 'leave-management'],
  ['GET', 'mobile'],
  ['POST', 'mobile/change-password'],
  ['GET', 'mobile/inbox'],
  ['POST', 'mobile/inbox'],
  ['GET', 'mobile/leave'],
  ['POST', 'mobile/leave'],
  ['GET', 'mobile/payrolls'],
  ['GET', 'mobile/people'],
  ['GET', 'mobile/sites'],
  ['GET', 'mobile/timesheets'],
  ['GET', 'notifications'],
  ['POST', 'notifications'],
  ['GET', 'onboarding-file'],
  ['POST', 'onboarding-file'],
  ['GET', 'payroll-adjustments'],
  ['POST', 'payroll-adjustments'],
  ['GET', 'payroll-batches'],
  ['POST', 'payroll-batches'],
  ['POST', 'payroll-import-preview'],
  ['GET', 'payroll-settlement'],
  ['POST', 'payroll-settlement'],
  ['GET', 'payroll-windows'],
  ['POST', 'payroll-windows'],
  ['GET', 'payslip'],
  ['GET', 'profile-change'],
  ['POST', 'profile-change'],
  ['GET', 'project-cost-catalog'],
  ['POST', 'project-cost-catalog'],
  ['GET', 'project-normal-time-readiness'],
  ['GET', 'project-salary-allocation'],
  ['POST', 'project-salary-allocation'],
  ['POST', 'project-salary-receipt'],
  ['GET', 'project-time-allocation'],
  ['POST', 'project-time-allocation'],
  ['GET', 'project-time-quantities'],
  ['POST', 'project-time-receipt'],
  ['GET', 'roster'],
  ['POST', 'roster'],
  ['GET', 'roster-planning'],
  ['POST', 'roster-planning'],
  ['GET', 'scheduling'],
  ['POST', 'scheduling'],
  ['GET', 'tenant-domains'],
  ['POST', 'tenant-domains'],
  ['GET', 'tenant-templates'],
  ['POST', 'tenant-templates'],
  ['GET', 'time-batches'],
  ['POST', 'time-batches'],
  ['GET', 'work-limits'],
  ['POST', 'work-limits'],
  ['GET', 'work-quantities'],
  ['POST', 'work-quantities'],
  ['GET', 'workspace'],
];

// GET endpoints that answer 200 with data for a member given only companyId;
// used to prove the cross-company check (and not some validation) denies.
const COMPANY_SCOPED_GETS = [
  'workspace',
  'workspace?list=people',
  'bank-exports',
  'employee-access',
  'face',
  'holiday-observances',
  'integrations',
  'leave-entitlements',
  'leave-management',
  'notifications',
  'payroll-adjustments',
  'payroll-batches',
  'roster-planning',
  'tenant-domains',
  'time-batches',
  'work-limits',
  'mobile',
  'mobile/inbox',
  'mobile/payrolls',
  'mobile/people',
  'mobile/sites',
  'mobile/timesheets',
  'agent',
];

const withCompany = (path: string, companyId: string) =>
  `/api/hr/${path}${path.includes('?') ? '&' : '?'}companyId=${encodeURIComponent(companyId)}`;

let other: Suite;
test.beforeAll(() => {
  // A second, unrelated company (B). Suite A comes from the `suite` fixture.
  other = seedSuite('api-security-b');
});

test.describe('anonymous callers', () => {
  test('every authenticated /api/hr endpoint refuses with 401 and no data', async ({
    request,
    suite,
  }) => {
    const failures: string[] = [];
    for (const [method, path] of HR_ENDPOINTS) {
      const url = withCompany(path, suite.companyId);
      const res =
        method === 'GET'
          ? await request.get(url)
          : await request.post(url, {
              headers: apiHeaders(),
              data: { companyId: suite.companyId, action: 'x', data: {} },
            });
      const status = res.status();
      const body = await res.text();
      const json = (() => {
        try {
          return JSON.parse(body);
        } catch {
          return null;
        }
      })();
      // family-correction-candidate style feature flags may 404; anything
      // else must be an auth refusal with the standard error envelope.
      const ok =
        (status === 401 || status === 403) &&
        json?.code === -1 &&
        json.data === undefined &&
        !body.includes(suite.companyName);
      if (!ok)
        failures.push(`${method} ${path} -> ${status} ${body.slice(0, 80)}`);
      expect(res.headers()['cache-control'] ?? '').toContain('no-store');
    }
    expect(failures).toEqual([]);
  });

  test('disabled candidate features answer 404 to anonymous callers', async ({
    request,
  }) => {
    for (const method of ['GET', 'POST'] as const) {
      const res =
        method === 'GET'
          ? await request.get('/api/hr/family-correction-candidate')
          : await request.post('/api/hr/family-correction-candidate', {
              headers: apiHeaders(),
              data: {},
            });
      expect([401, 403, 404]).toContain(res.status());
      expect((await res.json()).data).toBeUndefined();
    }
  });

  test('notification webhook rejects unsigned calls', async ({ request }) => {
    for (const res of [
      await request.get('/api/hr/notifications-webhook'),
      await request.post('/api/hr/notifications-webhook', { data: {} }),
    ])
      expect([401, 403]).toContain(res.status());
  });

  test('a forged session cookie is treated as anonymous', async ({
    request,
    suite,
  }) => {
    const real = suite.actors.admin.cookies[0];
    const res = await request.get(withCompany('workspace', suite.companyId), {
      headers: { cookie: `${real.name}=forged-token.forged-signature` },
    });
    expect(res.status()).toBe(401);
  });

  test('platform admin API refuses anonymous callers', async ({ request }) => {
    for (const path of [
      '/api/admin/users',
      '/api/admin/roles',
      '/api/admin/permissions',
      '/api/admin/config',
      '/api/admin/posts',
      '/api/admin/categories',
      '/api/admin/invite-codes',
      '/api/admin/tickets',
      '/api/admin/credits',
      '/api/admin/orders',
      '/api/admin/subscriptions',
      '/api/admin/analytics/overview',
    ]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(401);
      expect((await res.json()).data).toBeUndefined();
    }
  });
});

test.describe('cross-company access', () => {
  test('company A admin sees its own company over the same endpoints', async ({
    request,
    suite,
  }) => {
    const admin = suite.actors.admin;
    for (const path of COMPANY_SCOPED_GETS) {
      const res = await request.get(withCompany(path, suite.companyId), {
        headers: apiHeaders(admin),
      });
      expect(res.status(), path).toBe(200);
    }
    const ws = await (
      await request.get(withCompany('workspace', suite.companyId), {
        headers: apiHeaders(admin),
      })
    ).json();
    expect(ws.data.company.id).toBe(suite.companyId);
    expect(ws.data.companies.map((c: { id: string }) => c.id)).not.toContain(
      other.companyId
    );
  });

  for (const role of ['admin', 'hr', 'finance', 'foreman'] as const)
    test(`company A ${role} passing company B's id is denied everywhere`, async ({
      request,
      suite,
    }) => {
      const actor = suite.actors[role];
      const leaks: string[] = [];
      for (const path of COMPANY_SCOPED_GETS) {
        const res = await request.get(withCompany(path, other.companyId), {
          headers: apiHeaders(actor),
        });
        const body = await res.text();
        if (
          res.status() !== 403 ||
          body.includes(other.companyName) ||
          body.includes(other.actors.admin.email)
        )
          leaks.push(`${path} -> ${res.status()} ${body.slice(0, 80)}`);
      }
      expect(leaks).toEqual([]);
    });

  test('company A admin cannot run commands in company B', async ({
    request,
    suite,
  }) => {
    const admin = suite.actors.admin;
    const grant = await hrCommand(request, admin, {
      companyId: other.companyId,
      action: 'member.save',
      data: { email: admin.email, role: 'admin' },
    });
    expect(grant.status(), await grant.text()).toBe(403);
    const rename = await hrCommand(request, admin, {
      companyId: other.companyId,
      action: 'company.save',
      data: { name: 'Hijacked by A', version: 1 },
    });
    expect(rename.status(), await rename.text()).toBe(403);

    // B is untouched and A did not become a member.
    const ws = await (
      await request.get(withCompany('workspace', other.companyId), {
        headers: apiHeaders(other.actors.admin),
      })
    ).json();
    expect(ws.data.company.name).toBe(other.companyName);
    expect(
      ws.data.members.map(
        (m: { userId?: string; email?: string }) => m.userId ?? m.email
      )
    ).not.toContain(admin.id);
    const mine = await (
      await request.get('/api/hr/workspace', { headers: apiHeaders(admin) })
    ).json();
    expect(mine.data.companies.map((c: { id: string }) => c.id)).not.toContain(
      other.companyId
    );
  });

  test('a company-less user is denied any company', async ({
    request,
    suite,
  }) => {
    const loner = suite.loner;
    for (const companyId of [suite.companyId, other.companyId]) {
      const res = await request.get(withCompany('workspace', companyId), {
        headers: apiHeaders(loner),
      });
      expect(res.status()).toBe(403);
    }
    // Without a companyId they get an empty workspace, not someone else's.
    const empty = await (
      await request.get('/api/hr/workspace', { headers: apiHeaders(loner) })
    ).json();
    expect(empty.data.company).toBeNull();
    expect(empty.data.people).toEqual([]);
  });

  test('cross-site browser writes are refused even with a valid session', async ({
    request,
    suite,
  }) => {
    const admin = suite.actors.admin;
    const res = await request.post('/api/hr/command', {
      headers: {
        ...apiHeaders(admin),
        Origin: 'https://evil.example',
      },
      data: {
        companyId: suite.companyId,
        action: 'company.save',
        data: { name: 'CSRF', version: 1 },
      },
    });
    expect([403, 421]).toContain(res.status());
    const sameSite = await request.post('/api/hr/command', {
      headers: {
        cookie: cookieHeader(admin),
        'sec-fetch-site': 'cross-site',
        Referer: `${E2E_ORIGIN}/zh/hr`,
      },
      data: {
        companyId: suite.companyId,
        action: 'company.save',
        data: { name: 'CSRF', version: 1 },
      },
    });
    expect([403, 421]).toContain(sameSite.status());
  });
});

test.describe('role permissions on /api/hr/command', () => {
  test('foreman cannot manage members or company details', async ({
    request,
    suite,
  }) => {
    const foreman = suite.actors.foreman;
    for (const role of ['admin', 'hr', 'foreman'])
      expect(
        (
          await hrCommand(request, foreman, {
            companyId: suite.companyId,
            action: 'member.save',
            data: { email: suite.loner.email, role },
          })
        ).status(),
        `member.save as ${role}`
      ).toBe(403);
    // Cannot demote or deactivate the company admin either.
    expect(
      (
        await hrCommand(request, foreman, {
          companyId: suite.companyId,
          action: 'member.save',
          data: { email: suite.actors.admin.email, role: 'foreman' },
        })
      ).status()
    ).toBe(403);
    expect(
      (
        await hrCommand(request, foreman, {
          companyId: suite.companyId,
          action: 'company.save',
          data: { name: 'Renamed by foreman', version: 1 },
        })
      ).status()
    ).toBe(403);
  });

  test('finance and caseworker cannot grant roles either', async ({
    request,
    suite,
  }) => {
    for (const role of ['finance', 'caseworker'] as const) {
      const res = await hrCommand(request, suite.actors[role], {
        companyId: suite.companyId,
        action: 'member.save',
        data: { email: suite.loner.email, role: 'admin' },
      });
      expect(res.status(), role).toBe(403);
    }
  });

  test('company stays unchanged and the loner was not added', async ({
    request,
    suite,
  }) => {
    const ws = await (
      await request.get(withCompany('workspace', suite.companyId), {
        headers: apiHeaders(suite.actors.admin),
      })
    ).json();
    expect(ws.data.company.name).toBe(suite.companyName);
    const memberIds = ws.data.members.map((m: { userId?: string }) => m.userId);
    expect(memberIds).toContain(suite.actors.foreman.id);
    expect(memberIds).not.toContain(suite.loner.id);
    // And the loner still has no company.
    const loner = await (
      await request.get('/api/hr/workspace', {
        headers: apiHeaders(suite.loner),
      })
    ).json();
    expect(loner.data.companies).toEqual([]);
  });

  test('foreman workspace hides the member directory', async ({
    request,
    suite,
  }) => {
    const res = await request.get(withCompany('workspace', suite.companyId), {
      headers: apiHeaders(suite.actors.foreman),
    });
    expect(res.status()).toBe(200);
    const ws = (await res.json()).data;
    expect(ws.membership.role).toBe('foreman');
    expect(ws.permissions).not.toContain('member.write');
    const emails = JSON.stringify(ws.members ?? []);
    expect(emails).not.toContain(suite.actors.finance.email);
  });
});
