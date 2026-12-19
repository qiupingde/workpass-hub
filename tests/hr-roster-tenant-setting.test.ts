import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

import { hrAuditLog, hrCompany } from '../src/config/db/hr-core-schema';
import { db, fixture } from './helpers/hr-roster-fixture';

const { atomic } = await import('../src/core/db/atomic');
const {
  readRosterTenantSetting,
  rosterTenantSettingGuard,
  saveRosterTenantSetting,
} = await import('../src/modules/hr/leave-management/roster-tenant-setting');

test('versioned roster tenant settings default off and reject concurrent or stale writes', async () => {
  for (const ddl of [
    `CREATE TABLE hr_roster_leave_feature (company_id TEXT PRIMARY KEY NOT NULL REFERENCES hr_company(id), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)), version INTEGER NOT NULL CHECK(version>0), updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TRIGGER hr_roster_leave_feature_update BEFORE UPDATE ON hr_roster_leave_feature WHEN NEW.company_id IS NOT OLD.company_id OR NEW.version <> OLD.version + 1 BEGIN SELECT RAISE(ABORT, 'invalid roster feature revision'); END`,
    `CREATE TRIGGER hr_roster_leave_feature_delete BEFORE DELETE ON hr_roster_leave_feature BEGIN SELECT RAISE(ABORT, 'roster feature cannot be deleted'); END`,
    `CREATE TRIGGER hr_roster_leave_feature_insert BEFORE INSERT ON hr_roster_leave_feature WHEN EXISTS (SELECT 1 FROM hr_roster_leave_feature WHERE company_id=NEW.company_id) OR NEW.version<>1 BEGIN SELECT RAISE(ABORT, 'roster feature cannot be replaced'); END`,
  ])
    await db().run(sql.raw(ddl));
  const a = await fixture(),
    b = await fixture();
  const oldGate = process.env.HR_ROSTER_LEAVE_TEST_GATE,
    oldTenantGate = process.env.HR_ROSTER_TENANT_SETTING_TEST;
  process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
  process.env.HR_ROSTER_TENANT_SETTING_TEST = '1';
  try {
    const { GET, POST } = await import('../src/routes/api/hr/leave-management');
    const { getLeaveManagement } =
      await import('../src/modules/hr/leave-management');
    const adminConfig: any = await getLeaveManagement(a.admin, {
      view: 'configuration',
    });
    const employeeConfig: any = await getLeaveManagement(a.employee, {
      view: 'configuration',
    });
    assert.equal(adminConfig.rosterPolicyPublishTestOnly, true);
    assert.equal(employeeConfig.rosterPolicyPublishTestOnly, undefined);
    const managerCapabilities: any = await getLeaveManagement(a.admin, {
      view: 'capabilities',
      formats: 'fixed-v1,roster-v2',
    });
    assert.equal(managerCapabilities.selectedFormat, 'roster-v2');
    assert.equal(managerCapabilities.roster.submit, false);
    const oldNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const production: any = await getLeaveManagement(a.admin, {
        view: 'configuration',
      });
      assert.equal(production.rosterPolicyPublishTestOnly, undefined);
      const prodCaps: any = await getLeaveManagement(a.admin, {
        view: 'capabilities',
        formats: 'fixed-v1,roster-v2',
      });
      assert.equal(prodCaps.selectedFormat, 'fixed-v1');
    } finally {
      process.env.NODE_ENV = oldNodeEnv;
    }
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const cookieFor = async (userId: string, token = randomUUID()) => {
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(token)
        .digest('base64');
      return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    };
    const adminCookie = await cookieFor(a.admin.userId),
      employeeCookie = await cookieFor(a.employee.userId);
    const settingUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: a.company.id, view: 'rosterFeature' })}`;
    assert.deepEqual(
      (
        await (
          await GET({
            request: new Request(settingUrl, {
              headers: { cookie: adminCookie },
            }),
          })
        ).json()
      ).data,
      { enabled: false, version: 0, available: true }
    );
    assert.equal(
      (
        await GET({
          request: new Request(settingUrl, {
            headers: { cookie: employeeCookie },
          }),
        })
      ).status,
      403
    );
    const crossUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: b.company.id, view: 'rosterFeature' })}`;
    assert.equal(
      (
        await GET({
          request: new Request(crossUrl, { headers: { cookie: adminCookie } }),
        })
      ).status,
      403
    );
    const httpSave = (cookie: string, enabled: boolean, version: number) =>
      POST({
        request: new Request('http://localhost:3000/api/hr/leave-management', {
          method: 'POST',
          headers: {
            cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: a.company.id,
            action: 'rosterFeature.save',
            data: { enabled, version },
          }),
        }),
      });
    assert.equal((await httpSave(employeeCookie, true, 0)).status, 403);
    assert.deepEqual(await readRosterTenantSetting(a.admin), {
      enabled: false,
      version: 0,
    });
    assert.deepEqual(await readRosterTenantSetting(b.admin), {
      enabled: false,
      version: 0,
    });
    await assert.rejects(
      saveRosterTenantSetting(a.employee, { enabled: true, version: 0 }),
      /permission/i
    );
    const contenders = await Promise.allSettled(
      [1, 2].map(() =>
        saveRosterTenantSetting(a.admin, { enabled: true, version: 0 })
      )
    );
    assert.equal(contenders.filter((r) => r.status === 'fulfilled').length, 1);
    const captured = await readRosterTenantSetting(a.admin);
    assert.deepEqual(captured, { enabled: true, version: 1 });
    assert.deepEqual(await readRosterTenantSetting(b.admin), {
      enabled: false,
      version: 0,
    });
    await assert.rejects(
      saveRosterTenantSetting(a.admin, { enabled: false, version: 0 }),
      /changed/i
    );
    assert.deepEqual(
      await saveRosterTenantSetting(a.admin, { enabled: false, version: 1 }),
      { enabled: false, version: 2 }
    );
    await assert.rejects(
      () =>
        atomic((q) => [
          rosterTenantSettingGuard(a.admin, captured),
          q
            .update(hrCompany)
            .set({ name: 'stale write' })
            .where(eq(hrCompany.id, a.company.id)),
        ]),
      /changed/i
    );
    assert.notEqual(
      (
        await db()
          .select()
          .from(hrCompany)
          .where(eq(hrCompany.id, a.company.id))
      )[0].name,
      'stale write'
    );
    for (const statement of [
      `delete from hr_roster_leave_feature where company_id='${a.company.id}'`,
      `insert or replace into hr_roster_leave_feature values('${a.company.id}',1,1,'test',1)`,
      `update hr_roster_leave_feature set enabled=1 where company_id='${a.company.id}'`,
    ])
      await assert.rejects(() => db().run(sql.raw(statement)));
    assert.equal((await httpSave(adminCookie, true, 2)).status, 200);
    assert.deepEqual(
      (
        await (
          await GET({
            request: new Request(settingUrl, {
              headers: { cookie: adminCookie },
            }),
          })
        ).json()
      ).data,
      { enabled: true, version: 3, available: true }
    );
    // Revoke the authenticated session immediately before the final read
    // guard / write transaction, rather than merely sending an expired cookie.
    const q = db(),
      originalBatch = q.batch;
    for (const mode of ['read', 'write'] as const) {
      const id = randomUUID();
      const cookie = await cookieFor(a.admin.userId, id);
      const auditBefore = await q
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, a.company.id));
      let revoked = false;
      q.batch = async function (statements: any[]) {
        if (!revoked) {
          revoked = true;
          await q.delete(session).where(eq(session.id, id));
        }
        return originalBatch.call(q, statements);
      };
      try {
        const response =
          mode === 'read'
            ? await GET({
                request: new Request(settingUrl, { headers: { cookie } }),
              })
            : await httpSave(cookie, false, 3);
        assert.equal(revoked, true);
        assert.equal(response.status, 409);
        assert.equal(((await response.json()) as any).data, undefined);
      } finally {
        q.batch = originalBatch;
      }
      assert.deepEqual(await readRosterTenantSetting(a.admin), {
        enabled: true,
        version: 3,
      });
      assert.deepEqual(
        await q
          .select()
          .from(hrAuditLog)
          .where(eq(hrAuditLog.companyId, a.company.id)),
        auditBefore
      );
      const freshCookie = await cookieFor(a.admin.userId);
      const retry =
        mode === 'read'
          ? await GET({
              request: new Request(settingUrl, {
                headers: { cookie: freshCookie },
              }),
            })
          : await httpSave(freshCookie, true, 3);
      assert.equal(retry.status, 200);
      if (mode === 'write') {
        assert.deepEqual(await readRosterTenantSetting(a.admin), {
          enabled: true,
          version: 4,
        });
      }
    }
    // Even an already-enabled tenant and both test flags cannot unlock the
    // feature when the actual service is running in production mode.
    const originalEnvironment = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const result = await GET({
        request: new Request(settingUrl, { headers: { cookie: adminCookie } }),
      });
      assert.deepEqual((await result.json()).data, {
        enabled: false,
        version: 0,
        available: false,
      });
      assert.equal((await httpSave(adminCookie, true, 3)).status, 404);
      const productionCaps: any = await getLeaveManagement(a.admin, {
        view: 'capabilities',
        formats: 'fixed-v1,roster-v2',
      });
      assert.equal(productionCaps.selectedFormat, 'fixed-v1');
      assert.equal(productionCaps.roster.submit, false);
    } finally {
      process.env.NODE_ENV = originalEnvironment;
    }
    assert.deepEqual(await readRosterTenantSetting(a.admin), {
      enabled: true,
      version: 4,
    });
    delete process.env.HR_ROSTER_TENANT_SETTING_TEST;
    const disabledConfig: any = await getLeaveManagement(a.admin, {
      view: 'configuration',
    });
    assert.equal(disabledConfig.rosterPolicyPublishTestOnly, undefined);
    assert.deepEqual(
      (
        await (
          await GET({
            request: new Request(settingUrl, {
              headers: { cookie: adminCookie },
            }),
          })
        ).json()
      ).data,
      { enabled: false, version: 0, available: false }
    );
    assert.equal((await httpSave(adminCookie, true, 3)).status, 404);
  } finally {
    if (oldGate === undefined) delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    else process.env.HR_ROSTER_LEAVE_TEST_GATE = oldGate;
    if (oldTenantGate === undefined)
      delete process.env.HR_ROSTER_TENANT_SETTING_TEST;
    else process.env.HR_ROSTER_TENANT_SETTING_TEST = oldTenantGate;
  }
});
