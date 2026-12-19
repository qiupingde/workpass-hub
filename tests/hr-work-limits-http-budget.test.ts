/** Real auth and D1 binding measurements; no remote deployment or CPU claim. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-limit-http-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-work-limit-http-budget-only',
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
const d1 = process.env.HR_WORK_LIMITS_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const measurements: D1Metrics[] = [];
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { createCompany, getContext } = await import('../src/modules/hr/core');
const { getAuth } = await import('../src/core/auth');
const { authenticatedUser } = await import('../src/server/hr/http');
const { GET } = await import('../src/routes/api/hr/work-limits');
after(async () => {
  if (process.env.HR_WORK_LIMIT_HTTP_METRICS_PATH)
    await writeFile(
      process.env.HR_WORK_LIMIT_HTTP_METRICS_PATH,
      JSON.stringify(
        {
          provider: d1 ? 'local-workerd-d1' : 'sqlite',
          measurements,
          scope:
            'Actual auth initialization, request authentication, company context and read route; service capacity is measured separately. No production CPU/quota simulation.',
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function measured<T>(label: string, run: () => Promise<T>) {
  if (!meter) return { result: await run(), calls: 0 };
  const { result, metrics } = await meter.run(label, run);
  measurements.push(metrics);
  return { result, calls: metrics.calls };
}
test('real request authentication and company context fit the reserved work-limit query budget', async () => {
  const id = randomUUID();
  await db()
    .insert(user)
    .values({
      id,
      name: 'Synthetic budget user',
      email: `${id}@budget.example.test`,
      emailVerified: true,
    });
  const company = await createCompany(id, { name: 'Synthetic HTTP budget' });
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: id,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const init = await measured(
    'cold-auth-initialization',
    async () => (await (await getAuth()).$context).authCookies.sessionToken.name
  );
  const cookie = `${init.result}=${encodeURIComponent(token + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64'))}`;
  const url = `http://localhost:3000/api/hr/work-limits?companyId=${company.id}&view=configuration`;
  const request = () =>
    new Request(url, { headers: { cookie, origin: 'http://localhost:3000' } });
  const auth = await measured(
    'authenticated-write-request-and-current-company',
    async () => {
      const account = await authenticatedUser(request(), true);
      assert.equal(account.id, id);
      const ctx = await getContext(account.id, company.id);
      assert.equal(ctx.companyId, company.id);
      return ctx;
    }
  );
  // The service test uses <= 40 binding calls; reserve ten for cold auth and context.
  if (meter)
    assert.ok(
      init.calls + auth.calls <= 10,
      `Cold auth + context used ${init.calls + auth.calls} calls`
    );
  const routed = await measured(
    'authenticated-configuration-route',
    async () => {
      const response = await GET({ request: request() });
      assert.equal(response.status, 200);
      const envelope = await response.json();
      assert.equal(envelope.code, 0);
      assert.equal(envelope.data.status, 'not_configured');
      assert.equal(envelope.data.canManage, true);
      return response.status;
    }
  );
  if (meter) assert.ok(routed.calls <= 50);
});
