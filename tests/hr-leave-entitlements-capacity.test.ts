import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';

import type {
  EntitlementAccountSummary,
  EntitlementAccrualPreview,
  EntitlementMutationResult,
  EntitlementPage,
} from '../src/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '../src/config/hr/leave-management';

const { fixture, db, d1, measured, coreCommand } =
  await import('./helpers/hr-roster-fixture');
const { leaveManagementCommand: manage } =
  await import('../src/modules/hr/leave-management');
const { leaveEntitlementCommand: command, getLeaveEntitlements: get } =
  await import('../src/modules/hr/leave-entitlements');
const { hrLeaveEntitlementLot: lots, hrLeaveEntitlementEvent: events } =
  await import('../src/config/db/hr-leave-entitlement-schema');

test(
  'EDCAP01 real service posts all 2,399 complete monthly periods atomically and replays without extra grants',
  { skip: process.env.HR_ENTITLEMENT_CAPACITY !== '1', timeout: 180000 },
  async (t) => {
    const f = await fixture(1);
    t.mock.timers.enable({
      apis: ['Date'],
      now: Date.parse('2199-12-31T04:00:00Z'),
    });
    const timings: Record<string, number> = {};
    const timed = async <T>(label: string, run: () => Promise<T>) => {
      const start = performance.now();
      try {
        return await measured(`EDCAP01-${label}`, run);
      } finally {
        timings[label] = Math.round((performance.now() - start) * 100) / 100;
      }
    };
    try {
      await coreCommand(f.admin, 'employment.save', {
        personId: f.people[0].id,
        employerName: 'Synthetic capacity employer',
        startOn: '2000-01-01',
        endOn: null,
        status: 'active',
      });
      const definition: LeavePolicyDefinition = {
        code: 'CAP2399',
        name: 'Synthetic maximum automatic period probe',
        leaveType: 'other',
        dailyMinutes: 540,
        dayStartTime: '09:00',
        workWeek: [1, 2, 3, 4, 5, 6, 7],
        entitlementMode: 'monthly',
        annualGrantMinutes: 0,
        monthlyAccrualMinutes: 0,
        allowNegative: false,
        allowedUnits: ['day', 'half_day'],
        funding: {
          kind: 'entitlement_lots',
          unit: 'day',
          grantTicks: 1,
          grantStartOn: '2000-01-01',
          automaticExpiry: { kind: 'none' },
          carry: {
            enabled: false,
            ratioBasisPoints: 0,
            capTicks: 0,
            validMonths: 6,
            maxGenerations: 0,
          },
          manualSourceKind: 'manual_confirmation',
          electionGroup: 'syntheticCapacity',
          applicabilityNote:
            'Synthetic arithmetic and persistence capacity, not a statutory grant',
        },
      };
      const p = await manage(f.admin, 'policy.save', {
        definition,
        idempotencyKey: randomUUID(),
      });
      await manage(f.admin, 'policy.publish', {
        id: p.id,
        version: 1,
        idempotencyKey: randomUUID(),
      });
      const input = { personId: f.people[0].id, policyId: p.id };
      const preview = (await timed('preview', () =>
        command(f.employee, 'accrual.preview', input)
      )) as EntitlementAccrualPreview;
      assert.equal(preview.canApply, true, JSON.stringify(preview.blockers));
      assert.equal(preview.periods.length, 2399);
      assert.equal(preview.totalTicks, 2399);
      assert.equal(preview.periods[0].key, '2000-01');
      assert.equal(preview.periods.at(-1)!.key, '2199-11');
      const data = {
        ...input,
        fingerprint: preview.fingerprint,
        idempotencyKey: randomUUID(),
      };
      const result = (await timed('apply', () =>
        command(f.employee, 'accrual.apply', data)
      )) as EntitlementMutationResult;
      const counts = async () => {
        const [l] = await db()
          .select({
            n: sql<number>`count(*)`,
            ticks: sql<number>`sum(${lots.grantedTicks})`,
          })
          .from(lots)
          .where(eq(lots.accountId, result.id));
        const [e] = await db()
          .select({ n: sql<number>`count(*)` })
          .from(events)
          .where(eq(events.accountId, result.id));
        return {
          lots: Number(l.n),
          ticks: Number(l.ticks),
          events: Number(e.n),
        };
      };
      const before = await counts();
      assert.deepEqual(before, { lots: 2399, ticks: 2399, events: 4798 });
      assert.deepEqual(
        await timed('replay', () => command(f.employee, 'accrual.apply', data)),
        result
      );
      assert.deepEqual(await counts(), before);
      const list = (await timed('accounts', () =>
        get(f.employee, { view: 'accounts' })
      )) as EntitlementPage<EntitlementAccountSummary>;
      assert.equal(list.total, 1);
      assert.equal(list.items[0].availableTicks, 2399);
      assert.equal(list.items[0].accrualDueTicks, 0);
      assert.equal(list.items[0].canAccrue, false);
      const again = (await timed('preview-after-posted', () =>
        command(f.employee, 'accrual.preview', input)
      )) as EntitlementAccrualPreview;
      assert.equal(again.periods.length, 0);
      assert.equal(again.canApply, false);
      const report = {
        passed: true,
        provider: d1 ? 'isolated-local-workerd-d1' : 'isolated-libsql-sqlite',
        scope:
          'Actual service calls. Fake company-local date only for the maximum supported complete-month boundary; not production latency/CPU certification.',
        periods: 2399,
        firstPeriod: '2000-01',
        lastPeriod: '2199-11',
        configurationLimit: 2400,
        counts: before,
        idempotentReplay: true,
        noSilentTruncation: true,
        timingsMs: timings,
      };
      if (process.env.HR_ENTITLEMENT_CAPACITY_REPORT)
        await writeFile(
          process.env.HR_ENTITLEMENT_CAPACITY_REPORT,
          JSON.stringify(report, null, 2) + '\n'
        );
      console.log(JSON.stringify(report));
    } catch (error) {
      if (process.env.HR_ENTITLEMENT_CAPACITY_REPORT)
        await writeFile(
          process.env.HR_ENTITLEMENT_CAPACITY_REPORT,
          JSON.stringify(
            {
              passed: false,
              provider: d1
                ? 'isolated-local-workerd-d1'
                : 'isolated-libsql-sqlite',
              timingsMs: timings,
              error: error instanceof Error ? error.message : String(error),
            },
            null,
            2
          ) + '\n'
        );
      throw error;
    } finally {
      t.mock.timers.reset();
    }
  }
);
