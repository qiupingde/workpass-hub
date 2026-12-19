import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@libsql/client';

import {
  applyD1Migrations,
  D1_MIGRATIONS_DIR,
  d1MigrationFiles,
  describeSchema,
  readD1Migration,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

/**
 * 0018 was never shipped and 0019+ are already in the chain. Shipped files are
 * never renumbered, so the gap is permanent (see docs/HR-CLOUDFLARE.md). A
 * later 0018 would sort before 0019-0021 yet run after them on deployed
 * databases, so new migrations must take the next number after the highest.
 */
// 0045 is absent from this chain; experimental 0046 was withdrawn. Neither
// number may be inserted before migrations that have already followed it.
const SKIPPED_MIGRATION_NUMBERS = new Set(['0018', '0045', '0046']);

test('D1 migration numbering is contiguous apart from documented gaps', async () => {
  const numbers = (await d1MigrationFiles()).map((name) => name.slice(0, 4));
  assert.equal(new Set(numbers).size, numbers.length, 'duplicate number');
  const highest = Number(numbers.at(-1));
  const expected = Array.from({ length: highest + 1 }, (_, i) =>
    String(i).padStart(4, '0')
  ).filter((n) => !SKIPPED_MIGRATION_NUMBERS.has(n));
  assert.deepEqual(numbers, expected);
});

test('table rebuilds never qualify columns with the temporary __new_ table name', async () => {
  // Some SQLite builds (confirmed: sqlite3 CLI 3.54.0) do not rewrite
  // "__new_x"."col" during ALTER TABLE __new_x RENAME TO x, so the RENAME
  // fails and the whole migration batch rolls back. Other engines rewrite it,
  // so this static check guards regardless of the local engine.
  for (const name of await d1MigrationFiles()) {
    const source = await readFile(join(D1_MIGRATIONS_DIR, name), 'utf8');
    assert.doesNotMatch(
      source,
      /["`[]?__new_\w+["`\]]?\s*\.\s*["`[]?\w/,
      `${name} references a column through a __new_ temporary table name`
    );
  }
});

test('full D1 migration chain applies on an empty database and matches the Drizzle schema', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-migration-chain-'));
  const migrated = createClient({ url: `file:${join(dir, 'migrated.db')}` });
  const pushedUrl = `file:${join(dir, 'pushed.db')}`;
  const pushed = createClient({ url: pushedUrl });
  try {
    const applied = await applyD1Migrations(migrated);
    assert.deepEqual(applied, await d1MigrationFiles());
    assert.deepEqual(
      (await migrated.execute('PRAGMA foreign_key_check')).rows,
      []
    );
    const result = spawnSync(
      process.execPath,
      [
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        '--schema=src/config/db/schema.sqlite.ts',
        `--url=${pushedUrl}`,
        '--force',
      ],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    // Production D1 is built only from migrations; tests mostly use push.
    // Any drift between the two must fail here, table by table.
    const fromMigrations = await describeSchema(migrated);
    const fromSchema = await describeSchema(pushed);
    assert.deepEqual(
      Object.keys(fromMigrations).sort(),
      Object.keys(fromSchema).sort()
    );
    const drift = Object.keys(fromSchema).flatMap((table) =>
      (['columns', 'indexes', 'foreignKeys', 'checks'] as const)
        .filter(
          (part) =>
            !isDeepStrictEqual(
              (fromMigrations[table] as any)[part],
              (fromSchema[table] as any)[part]
            )
        )
        .map((part) => ({
          table,
          part,
          migrations: (fromMigrations[table] as any)[part],
          schema: (fromSchema[table] as any)[part],
        }))
    );
    assert.deepEqual(
      drift,
      [],
      'migrations/d1 drifted from the Drizzle schema'
    );
  } finally {
    pushed.close();
    await cleanupHrTest(dir, { $client: migrated });
  }
});

const sqliteCli = spawnSync('sqlite3', ['-version'], { encoding: 'utf8' });

test(
  'full D1 migration chain applies with the system sqlite3 engine',
  {
    skip:
      sqliteCli.status === 0
        ? false
        : 'sqlite3 CLI not installed; the static __new_ check still guards this',
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'workpass-migration-cli-'));
    try {
      const database = join(dir, 'cli.db');
      for (const name of await d1MigrationFiles()) {
        // One transaction per file, like D1. -bail stops at the first error.
        const script = `BEGIN;\n${(await readD1Migration(name)).join(';\n')};\nCOMMIT;\n`;
        const run = spawnSync('sqlite3', ['-bail', database], {
          input: script,
          encoding: 'utf8',
        });
        assert.equal(
          run.status,
          0,
          `${name} failed on sqlite ${sqliteCli.stdout.split(' ')[0]}: ${run.stderr}`
        );
      }
      const managed = spawnSync(
        'sqlite3',
        [
          database,
          "SELECT sql FROM sqlite_master WHERE name='hr_leave_managed_request'",
        ],
        { encoding: 'utf8' }
      );
      assert.match(managed.stdout, /hr_leave_managed_funding/);
      assert.doesNotMatch(managed.stdout, /__new_/);
    } finally {
      await cleanupHrTest(dir);
    }
  }
);

test('full D1 migration chain applies on local workerd D1, one batch per file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-migration-d1-'));
  const configPath = join(dir, 'wrangler.json');
  // Local workerd only: no account, remote ID or deployment config is used.
  await writeFile(
    configPath,
    JSON.stringify({
      name: 'isolated-migration-test',
      compatibility_date: '2025-01-01',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'isolated-migration-test',
          database_id: '00000000-0000-0000-0000-000000000002',
        },
      ],
    })
  );
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy<{ DB: any }>({
    configPath,
    persist: { path: join(dir, 'd1') },
  });
  try {
    for (const name of await d1MigrationFiles()) {
      const statements = await readD1Migration(name);
      await assert.doesNotReject(
        proxy.env.DB.batch(
          statements.map((sql: string) => proxy.env.DB.prepare(sql))
        ),
        `${name} failed on local D1`
      );
    }
    const managed = await proxy.env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name='hr_leave_managed_request'"
    ).first();
    assert.match(String(managed?.sql), /hr_leave_managed_funding/);
    assert.doesNotMatch(String(managed?.sql), /__new_/);
    for (const table of ['hr_organization_unit', 'hr_tenant_role_policy'])
      assert.ok(
        await proxy.env.DB.prepare(
          'SELECT name FROM sqlite_master WHERE type=? AND name=?'
        )
          .bind('table', table)
          .first(),
        `${table} missing after the chain`
      );
  } finally {
    await proxy.dispose();
    await cleanupHrTest(dir);
  }
});
