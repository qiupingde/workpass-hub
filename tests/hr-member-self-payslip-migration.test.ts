import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('payslip access migration preserves existing membership and defaults to enabled', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-payslip-access-migration-')
  );
  const client = createClient({ url: `file:${join(dir, 'test.db')}` });
  try {
    await applyD1Migrations(client, { until: '0058_' });
    await client.execute(
      "INSERT INTO hr_membership(id,company_id,user_id,person_id,role,active,version,created_at,updated_at) VALUES ('m','c','u','p','employee',1,3,1,2)"
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0058_member_self_payslip.sql', 'utf8')
    );
    const rows = (
      await client.execute(
        "SELECT id,company_id,user_id,person_id,role,active,version,self_payslip_enabled FROM hr_membership WHERE id='m' "
      )
    ).rows;
    assert.deepEqual(Object.values(rows[0]), [
      'm',
      'c',
      'u',
      'p',
      'employee',
      1,
      3,
      1,
    ]);
    await client.execute(
      "UPDATE hr_membership SET self_payslip_enabled=0 WHERE id='m'"
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_membership SET self_payslip_enabled=2 WHERE id='m'"
      )
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_membership SET self_payslip_enabled=NULL WHERE id='m'"
      )
    );
  } finally {
    client.close();
    await cleanupHrTest(dir);
  }
});
