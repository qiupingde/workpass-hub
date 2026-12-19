/** Bounded real-service capacity. Bulk SQL seeds are synthetic, not HTTP approvals. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  WorkQuantityMutationResult,
  WorkQuantityPreview,
  WorkQuantityStatement,
} from '../src/config/hr/work-quantities';
import { measureD1 } from './helpers/d1-metrics';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-quantity-capacity-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-quantity-capacity-test-only',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const d1 = process.env.HR_WORK_QUANTITIES_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const { db } = await import('../src/core/db'),
  { hrTimesheet } = await import('../src/config/db/hr-operations-schema'),
  {
    hrWorkQuantityStatement: statements,
    hrWorkQuantityClaim: claims,
    hrWorkQuantityLine: lines,
  } = await import('../src/config/db/hr-work-quantity-schema'),
  { quantityFixture, allowanceDefinition } =
    await import('./helpers/hr-work-quantities-fixture');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function measured<T>(label: string, run: () => Promise<T>) {
  if (!meter) return run();
  const { result, metrics } = await meter.run(label, run);
  console.log('WORK_QUANTITY_CAPACITY', JSON.stringify(metrics));
  assert.ok(
    metrics.calls <= 40,
    `${label}: ${metrics.calls} service D1 calls exceeds 40 (authentication excluded)`
  );
  assert.ok(metrics.maxBindingsPerStatement <= 100, `${label}: bind limit`);
  assert.ok(
    metrics.maxBoundValueBytes <= 2_000_000,
    `${label}: D1 value limit`
  );
  assert.equal(metrics.failedCalls, 0);
  return result;
}

test(
  '1000 canonical sources and 2000 output lines support real lifecycle, exact replay and whole-input capacity rejection',
  { skip: process.env.HR_WORK_QUANTITY_CAPACITY !== '1', timeout: 900000 },
  async () => {
    const f = await quantityFixture(),
      sites = [f.site.id, f.siteB.id];
    for (let i = 2; i < 40; i++)
      sites.push(
        (
          await f.coreCommand(f.admin, 'site.save', {
            name: `Synthetic capacity site ${i}`,
          })
        ).id
      );
    const rows: Array<typeof hrTimesheet.$inferInsert> = [];
    for (let day = 1; day <= 31; day++)
      for (let i = 0; i < (day === 1 ? 40 : 32); i++) {
        const hhmm = (minute: number) =>
          `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
        rows.push({
          id: randomUUID(),
          companyId: f.company.id,
          personId: f.person.id,
          siteId: sites[i]!,
          date: `2030-03-${String(day).padStart(2, '0')}`,
          startTime: hhmm(540 + i),
          endTime: hhmm(541 + i),
          normalMinutes: 1,
          otMinutes: 0,
          breakMinutes: 0,
          source: 'manual',
          status: 'approved',
          version: 3,
          createdBy: f.admin.userId,
          createdAt: 1,
          updatedAt: 1,
          submittedBy: f.admin.userId,
          submittedAt: 1,
          reviewedBy: f.admin.userId,
          reviewedAt: 1,
          reviewReason: 'Synthetic bulk capacity seed',
        });
      }
    assert.equal(rows.length, 1000);
    // Each insert has <= 100 binds; this setup is outside service measurements.
    for (let i = 0; i < rows.length; i += 4)
      await db()
        .insert(hrTimesheet)
        .values(rows.slice(i, i + 4));
    const occurrence = {
      ...allowanceDefinition(),
      code: 'VISITS',
      unit: 'occurrence' as const,
      perSite: true,
      stackingGroup: 'visits',
    };
    const hour = { ...allowanceDefinition(), perSite: true };
    await f.publish(occurrence);
    await f.publish(hour);
    const preview = await measured('preview-1000-sources-2000-lines', () =>
      f.preview('2030-03-01', '2030-03-31')
    );
    assert.equal(preview.status, 'ready');
    assert.equal(preview.sourceReferences.length, 1000);
    assert.equal(preview.allowances.length, 2000);
    assert.equal(
      preview.allowances.filter((x) => x.code === 'VISITS').length,
      1000
    );
    assert.ok(
      preview.allowances
        .filter((x) => x.code === 'HOURS')
        .every(
          (x) => x.quantity.numerator === 1 && x.quantity.denominator === 60
        )
    );
    const draft = await measured('create-2000-lines', () => f.draft(preview));
    const commandData = {
      ...draft,
      reason: 'Synthetic capacity confirmation',
      idempotencyKey: randomUUID(),
    };
    const confirmed = (await measured('confirm-2000-lines', () =>
      f.command(f.admin, 'statement.confirm', commandData)
    )) as WorkQuantityMutationResult;
    assert.deepEqual(
      await measured('confirm-exact-replay', () =>
        f.command(f.admin, 'statement.confirm', commandData)
      ),
      confirmed
    );
    const detail = (await measured('detail-2000-lines', () =>
      f.get(f.admin, { view: 'statement', id: draft.id })
    )) as WorkQuantityStatement;
    assert.equal(detail.preview.allowances.length, 2000);
    assert.equal(detail.status, 'confirmed');
    assert.equal(detail.sourceCurrent, true);
    const replaced = (await measured('replace-2000-lines', () =>
      f.command(f.admin, 'statement.replace', {
        ...confirmed,
        expectedFingerprint: preview.sourceFingerprint,
        idempotencyKey: randomUUID(),
      })
    )) as WorkQuantityMutationResult;
    const next = await measured('confirm-replacement-2000-lines', () =>
      f.confirm(replaced)
    );
    const old = (await f.get(f.admin, {
      view: 'statement',
      id: draft.id,
    })) as WorkQuantityStatement;
    assert.equal(old.status, 'superseded');
    await measured('cancel-2000-lines', () =>
      f.command(f.admin, 'statement.cancel', {
        ...next,
        reason: 'Synthetic capacity cancellation',
        idempotencyKey: randomUUID(),
      })
    );
    const [active] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(claims)
      .where(and(eq(claims.companyId, f.company.id), eq(claims.active, 1)));
    assert.equal(active.n, 0);
    const before = await db()
      .select()
      .from(hrTimesheet)
      .where(eq(hrTimesheet.companyId, f.company.id))
      .orderBy(hrTimesheet.id);
    assert.equal(before.length, 1000);
    assert.ok(
      before.every(
        (x: typeof hrTimesheet.$inferSelect) =>
          x.status === 'approved' && x.version === 3 && x.normalMinutes === 1
      )
    );
    const extra = {
      ...rows[0]!,
      id: randomUUID(),
      date: '2030-03-31',
      startTime: '11:00',
      endTime: '11:01',
    };
    await db().insert(hrTimesheet).values(extra);
    await assert.rejects(
      () => f.preview('2030-03-01', '2030-03-31'),
      /narrower|1000|capacity|many/i
    );
    await db().delete(hrTimesheet).where(eq(hrTimesheet.id, extra.id));
    await f.publish({
      ...allowanceDefinition(),
      code: 'EXTRA',
      stackingGroup: 'extra',
      perSite: true,
    });
    const blocked = await measured('preview-reject-over-2000-lines', () =>
      f.preview('2030-03-01', '2030-03-31')
    );
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.canCreate, false);
    const count = async () =>
      Promise.all(
        [statements, lines, claims].map(
          async (table) =>
            (
              await db()
                .select({ n: sql<number>`count(*)` })
                .from(table)
                .where(eq(table.companyId, f.company.id))
            )[0].n
        )
      );
    const counts = await count();
    await assert.rejects(() => f.draft(blocked), /blockers|policies/i);
    assert.deepEqual(
      await count(),
      counts,
      'over-capacity create must leave no partial statement, lines or claims'
    );
  }
);
