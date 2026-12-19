import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0034 preserves existing task data and leaves origin unset', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-task-migration-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await sqlite.execute(
    'create table hr_task (id text primary key, title text not null, status text not null, notes text not null)'
  );
  await sqlite.execute(
    'create table hr_onboarding_draft (id text primary key, policy_json text not null, data_json text not null)'
  );
  const d1 = process.env.HR_TASK_MIGRATION_D1 === '1';
  const dispose = d1
    ? await (await import('./helpers/local-d1')).useLocalD1(dir, url)
    : undefined;
  const driver: any = d1 ? (globalThis as any).__CF_ENV__.DB : null;
  const run = async (sql: string) =>
    d1 ? driver.prepare(sql).run() : sqlite.execute(sql);
  const rows = async (sql: string) =>
    d1
      ? (await driver.prepare(sql).all()).results
      : (await sqlite.execute(sql)).rows;
  try {
    await run(
      "insert into hr_task(id,title,status,notes) values('old','Old task','todo','Keep')"
    );
    await run(
      `insert into hr_onboarding_draft(id,policy_json,data_json) values('legacy','{}','{"checklist":[]}'),('configured','{"version":1,"rules":{"fatherName":"deferrable"}}','{"checklist":[{"key":"profile_custom_old"}]}')`
    );
    for (const statement of (
      await readFile('migrations/d1/0034_onboarding_task_origin.sql', 'utf8')
    )
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean))
      await run(statement);
    const [old] = await rows("select * from hr_task where id='old'");
    assert.equal(old.title, 'Old task');
    assert.equal(old.status, 'todo');
    assert.equal(old.notes, 'Keep');
    assert.equal(old.onboarding_draft_id, null);
    assert.equal(old.onboarding_profile_field, null);
    const drafts = await rows('select * from hr_onboarding_draft order by id');
    assert.equal(drafts.length, 2);
    assert.ok(drafts.every((draft: any) => draft.profile_guard_version === 0));
    assert.match(drafts[0].policy_json, /fatherName/);
    assert.match(drafts[0].data_json, /profile_custom_old/);
    assert.equal(drafts[1].policy_json, '{}');
  } finally {
    await dispose?.();
    sqlite.close();
    await cleanupHrTest(dir);
  }
});
