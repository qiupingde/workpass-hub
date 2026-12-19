import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  candidateWageTable,
  candidateWageTriggers,
} from '../src/modules/hr/project-cost/report-trigger-manifest';
import { d1MigrationStatements } from './helpers/d1-migrations';

test('test-only project wage trigger manifest matches the reviewed SQL exactly', async () => {
  const sql = await readFile(
    'migrations/candidates/project_wage_revision_review.sql',
    'utf8'
  );
  const expected = d1MigrationStatements(sql)
    .filter((x) => /^CREATE TRIGGER /i.test(x))
    .map((statement) => ({
      name: /^CREATE TRIGGER\s+(\w+)/i.exec(statement)![1],
      sql: statement.replace(/;\s*$/, ''),
    }));
  assert.equal(expected.length, 88);
  assert.equal(new Set(expected.map((x) => x.name)).size, expected.length);
  assert.deepEqual(candidateWageTriggers, expected);
  const table = d1MigrationStatements(sql).find((x) =>
    /^CREATE TABLE hr_project_wage_revision/i.test(x)
  );
  assert.equal(candidateWageTable, table?.replace(/;\s*$/, ''));
});
