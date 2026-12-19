import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';

import { errorResponse } from '../src/server/hr/http';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('local D1 query failures do not disclose SQL and return a server error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-d1-http-error-'));
  let proxy: any;
  try {
    const configPath = join(dir, 'wrangler.json');
    await writeFile(
      configPath,
      JSON.stringify({
        name: 'isolated-http-error',
        compatibility_date: '2025-01-01',
        d1_databases: [
          {
            binding: 'DB',
            database_name: 'isolated-http-error',
            database_id: '00000000-0000-0000-0000-000000000015',
          },
        ],
      })
    );
    const { getPlatformProxy } = await import('wrangler');
    proxy = await getPlatformProxy<{ DB: any }>({
      configPath,
      persist: { path: join(dir, 'd1') },
    });
    const db = drizzle(proxy.env.DB);
    let failure: unknown;
    try {
      await db.run(
        sql`select calculation_mode from missing_table where id=${'synthetic-private-value'}`
      );
      assert.fail('query should fail');
    } catch (error) {
      failure = error;
    }
    const response = errorResponse(failure);
    assert.equal(response.status, 500);
    assert.doesNotMatch(
      JSON.stringify(await response.json()),
      /missing_table|calculation_mode|synthetic-private-value/i
    );
  } finally {
    await proxy?.dispose();
    await cleanupHrTest(dir);
  }
});
