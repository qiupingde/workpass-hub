import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('organization translations migration preserves existing names and legacy inserts', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-org-translation-migration-')
  );
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  let dispose: (() => Promise<void>) | undefined;
  try {
    await applyD1Migrations(sqlite, {
      until: '0054_organization_name_translations.sql',
    });
    if (process.env.HR_ORG_TRANSLATION_MIGRATION_D1 === '1')
      dispose = await useLocalD1(dir, url);
    const binding = dispose ? (globalThis as any).__CF_ENV__.DB : undefined;
    const batch = (statements: string[]) =>
      binding
        ? binding.batch(
            statements.map((statement) => binding.prepare(statement))
          )
        : sqlite.batch(statements, 'write');
    const rows = async (statement: string) =>
      binding
        ? (await binding.prepare(statement).all()).results
        : (await sqlite.execute(statement)).rows;
    await batch([
      "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic company',1,1)",
      "insert into hr_organization_unit(id,company_id,kind,name,name_key,active,version,created_at,updated_at) values('old','c','department','Operations','operations',1,3,1,2)",
    ]);
    const before = JSON.stringify(
      await rows(
        "select id,company_id,kind,name,name_key,active,version,created_at,updated_at from hr_organization_unit where id='old'"
      )
    );
    await batch(
      await readD1Migration('0054_organization_name_translations.sql')
    );
    assert.equal(
      JSON.stringify(
        await rows(
          "select id,company_id,kind,name,name_key,active,version,created_at,updated_at from hr_organization_unit where id='old'"
        )
      ),
      before
    );
    assert.equal(
      (
        await rows(
          "select name_translations_json from hr_organization_unit where id='old'"
        )
      )[0].name_translations_json,
      null
    );
    await batch([
      "insert into hr_organization_unit(id,company_id,kind,name,name_key,active,version,created_at,updated_at) values('new','c','position','Operator','operator',1,1,1,1)",
    ]);
    assert.equal(
      (
        await rows(
          "select name_translations_json from hr_organization_unit where id='new'"
        )
      )[0].name_translations_json,
      null
    );
  } finally {
    await dispose?.();
    await cleanupHrTest(dir, { $client: sqlite });
  }
});
