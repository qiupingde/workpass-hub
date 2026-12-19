import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import type {
  WorkQuantityMutationResult,
  WorkQuantityStatement,
} from '../src/config/hr/work-quantities';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  adjustmentDefinition,
  allowanceDefinition,
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const enabled = process.env.HR_WORK_QUANTITIES_RICH_CAPACITY === '1',
  directory = await mkdtemp(join(tmpdir(), 'workpass-quantity-rich-capacity-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-quantity-rich-capacity-only',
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
    : undefined,
  meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const { db } = await import('../src/core/db'),
  measurements: D1Metrics[] = [];
after(async () => {
  if (process.env.HR_QUANTITY_RICH_METRICS_PATH)
    await writeFile(
      process.env.HR_QUANTITY_RICH_METRICS_PATH,
      JSON.stringify(
        {
          provider: d1 ? 'local-workerd-d1' : 'sqlite',
          scope:
            'Actual service functions after 31 synthetic correction→calculation→time approval command chains; no HTTP, device ingestion or production CPU assertion.',
          measurements,
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function measured<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (!meter) return fn();
  const { result, metrics } = await meter.run(label, fn);
  measurements.push(metrics);
  assert.ok(metrics.calls <= 40, `${label} calls ${metrics.calls}`);
  assert.ok(metrics.maxBindingsPerStatement <= 100);
  assert.ok(metrics.maxSqlBytes <= 100000);
  assert.ok(metrics.maxBoundValueBytes <= 2000000);
  return result;
}
test(
  '31 complete rich business-days remain set-based through preview/create/confirm/history/replay/replacement',
  { skip: !enabled, timeout: 600000 },
  async () => {
    const f = await quantityFixture(),
      start = new Date(Date.now() - 33 * 86400000).toISOString().slice(0, 10),
      days = Array.from({ length: 31 }, (_, i) =>
        new Date(Date.parse(start + 'T00:00:00Z') + i * 86400000)
          .toISOString()
          .slice(0, 10)
      );
    for (const date of days) await richQuantityDay(f, date);
    await f.publish(adjustmentDefinition(start));
    await f.publish(allowanceDefinition(start));
    const p = await measured('preview-rich31', () =>
      f.preview(start, days.at(-1)!)
    );
    assert.equal(p.status, 'ready', JSON.stringify(p.blockers));
    assert.equal(p.sources.richDays.length, 31);
    assert.ok(p.sources.richDays.every((d) => d.status === 'verified'));
    assert.equal(p.sources.sessions.length, 31);
    assert.equal(p.adjustments.length, 31);
    assert.equal(p.allowances.length, 31);
    const draft = await measured('create-rich31', () => f.draft(p)),
      body = {
        ...draft,
        reason: 'Synthetic complete 31-day quantity confirmation',
        idempotencyKey: randomUUID(),
      },
      confirmed = (await measured('confirm-rich31', () =>
        f.command(f.admin, 'statement.confirm', body)
      )) as WorkQuantityMutationResult;
    assert.deepEqual(
      await measured('replay-rich31', () =>
        f.command(f.admin, 'statement.confirm', body)
      ),
      confirmed
    );
    const detail = (await measured('detail-rich31', () =>
      f.get(f.admin, { view: 'statement', id: draft.id })
    )) as WorkQuantityStatement;
    assert.equal(detail.sourceCurrent, true);
    assert.equal(
      detail.preview.adjustments.reduce((n, a) => n + a.deductedMinutes, 0),
      31 * 15
    );
    const own = (await measured('employee-detail-rich31', () =>
      f.get(f.contexts.worker!, { view: 'statement', id: draft.id })
    )) as WorkQuantityStatement;
    assert.equal(own.preview.policyReferences.length, 2);
    assert.equal(own.reason, null);
    const foreman = (await measured('foreman-detail-rich31', () =>
      f.get(f.contexts.foreman!, { view: 'statement', id: draft.id })
    )) as WorkQuantityStatement;
    assert.equal(foreman.preview.allowances[0]!.rateVisibility, 'withheld');
    const replacement = (await measured('replace-rich31', () =>
      f.command(f.admin, 'statement.replace', {
        ...confirmed,
        expectedFingerprint: p.sourceFingerprint,
        idempotencyKey: randomUUID(),
      })
    )) as WorkQuantityMutationResult;
    const next = await measured('confirm-replacement-rich31', () =>
      f.confirm(replacement)
    );
    await measured('cancel-rich31', () =>
      f.command(f.admin, 'statement.cancel', {
        ...next,
        reason: 'Synthetic capacity cancellation',
        idempotencyKey: randomUUID(),
      })
    );
  }
);
