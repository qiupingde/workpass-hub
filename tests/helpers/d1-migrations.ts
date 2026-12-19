import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from '@libsql/client';

export const D1_MIGRATIONS_DIR = 'migrations/d1';

// These published migrations use several anonymous CHECKs while Drizzle emits
// the same predicates as one named conjunction. Keep both exact fingerprints:
// changing either definition must fail the migration-chain test for review.
const legacyEquivalentChecks: Record<string, readonly string[]> = {
  hr_bank_beneficiary: [
    '5579dea7638e5423c9625282d513bce1358c3e485f929d489be35d5c7e69f62b',
    '8fd745be148513dd45152fadf1de0cae8243cd89d4d6904a9322a09e5863b864',
  ],
  hr_face_session: [
    '683784d33a9f651d57d758d5ffa1bdbe1ad8d558b1838710f83dba2c59de99dc',
    'eef5ade60a7d2ae8aa045082f2938ffc3b9f29f5bbf6120c6263dd7aaade2d56',
  ],
  hr_leave_source_month_assignment: [
    'd22c66b08b1d898d26d49d1d052a1fe6702db4999e5bea10195d9cd39f6eea07',
    '5216b94044e9301514e90d9b8b5e747d413532f1e2cc2bd3b20aa273990e145a',
  ],
  hr_leave_source_month_revocation: [
    'ddc42415b20a83769cfb783eb58c8fd22872887f31f02864100fa459ea38d239',
    '0b4a782305cc273d5f079fe4cfe0f915f9bcf80284ed1fef4881d090db09a8b6',
  ],
  hr_leave_source_publication: [
    'e7a75e13c796cfc80bb8b1e23b90d948031fa14e69a17bf19b194cb8169deb73',
    '4cc94d864f4b3b043679ceeef030556a6ed38b84e61c57d0afa5d43db18c7008',
  ],
  hr_payroll_public_financial_snapshot: [
    'c63ca935edb3a2051cde2cff4669161b1814a6b0b7e9084df280a7a0b448024e',
    '69db7469bfd32b6b13dd7e180b425f216ccde535e7679ce0e5a2488da5de2faa',
  ],
};

/** Extract complete CHECK expressions, respecting nested parentheses and quoted literals. */
export function extractCheckExpressions(source: string): string[] {
  const checks: string[] = [];
  const pattern = /\bCHECK\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    let depth = 1,
      position = pattern.lastIndex,
      quote = '';
    for (; position < source.length && depth; position++) {
      const char = source[position];
      if (quote) {
        if (char === quote) {
          if (source[position + 1] === quote) position++;
          else quote = '';
        }
      } else if (char === "'" || char === '"' || char === '`') quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
    }
    if (depth || quote) throw new Error('Malformed CHECK expression');
    checks.push(
      source
        .slice(pattern.lastIndex, position - 1)
        .replace(/\s+/g, ' ')
        .trim()
    );
    pattern.lastIndex = position;
  }
  return checks;
}

export function comparableChecks(table: string, source: string): string[] {
  const named = [...source.matchAll(/CONSTRAINT\s+["`]?(\w+)["`]?\s+CHECK/gi)]
    .map((m) => m[1])
    .sort();
  const allowed = legacyEquivalentChecks[table];
  if (!allowed) return named;
  const digest = createHash('sha256')
    .update(JSON.stringify(extractCheckExpressions(source)))
    .digest('hex');
  return allowed.includes(digest)
    ? [`verified-legacy-checks:${table}`]
    : [`unreviewed-checks:${digest}`, ...named];
}

/** Shipped D1 migration file names in the order wrangler applies them. */
export async function d1MigrationFiles() {
  return (await readdir(D1_MIGRATIONS_DIR))
    .filter((name) => /^\d{4}_[\w-]+\.sql$/.test(name))
    .sort();
}

/**
 * Split one migration into executable statements. drizzle-kit files use
 * `--> statement-breakpoint`; hand-written files are plain `;`-terminated
 * DDL. Trigger bodies with internal line-ending semicolons must be enclosed
 * in a statement-breakpoint block; single-line trigger bodies also work.
 */
export function d1MigrationStatements(source: string) {
  return source
    .split('--> statement-breakpoint')
    .flatMap((part) => {
      const cleaned = part.replace(/^\s*--.*$/gm, '').trim();
      return /^create\s+trigger/i.test(cleaned)
        ? [cleaned]
        : cleaned.split(/;\s*$/m);
    })
    .map((statement) => statement.trim())
    .filter(Boolean);
}

export async function readD1Migration(name: string) {
  return d1MigrationStatements(
    await readFile(join(D1_MIGRATIONS_DIR, name), 'utf8')
  );
}

/**
 * Apply the real migration chain the way D1 does: every file is one
 * all-or-nothing batch, in file-name order. `from` starts at that file and
 * `until` stops before that file.
 */
export async function applyD1Migrations(
  client: Client,
  options: { from?: string; until?: string } = {}
) {
  const applied: string[] = [];
  for (const name of await d1MigrationFiles()) {
    if (options.from && name < options.from) continue;
    if (options.until && name >= options.until) break;
    try {
      await client.batch(await readD1Migration(name), 'write');
    } catch (error) {
      throw new Error(`D1 migration ${name} failed: ${String(error)}`, {
        cause: error,
      });
    }
    applied.push(name);
  }
  return applied;
}

/** Comparable structure of every app table: columns, indexes, FKs and CHECK names. */
export async function describeSchema(client: Client) {
  const tables = (
    await client.execute(
      "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_\\_drizzle%' ESCAPE '\\' AND name NOT LIKE '_cf_%' ORDER BY name"
    )
  ).rows;
  const result: Record<string, unknown> = {};
  for (const table of tables) {
    const name = String(table.name);
    const quoted = `"${name.replaceAll('"', '""')}"`;
    const columns = (
      await client.execute(`PRAGMA table_xinfo(${quoted})`)
    ).rows.map((c) => ({
      name: c.name,
      type: String(c.type).toLowerCase(),
      notnull: Number(c.notnull),
      dflt: c.dflt_value === null ? null : normalizeDefault(c.dflt_value),
      pk: Number(c.pk),
    }));
    // ALTER TABLE ADD COLUMN appends, so physical column order is not schema.
    columns.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const indexes = [];
    for (const index of (await client.execute(`PRAGMA index_list(${quoted})`))
      .rows) {
      if (String(index.origin) === 'pk') continue;
      const indexColumns = (
        await client.execute(
          `PRAGMA index_info("${String(index.name).replaceAll('"', '""')}")`
        )
      ).rows.map((c) => c.name);
      indexes.push({
        // Auto-named UNIQUE column constraints differ only in their generated names.
        name: String(index.name).startsWith('sqlite_autoindex_')
          ? 'autoindex'
          : index.name,
        unique: Number(index.unique),
        partial: Number(index.partial),
        columns: indexColumns,
      });
    }
    indexes.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const foreignKeys = (
      await client.execute(`PRAGMA foreign_key_list(${quoted})`)
    ).rows
      .map((fk) => ({ from: fk.from, table: fk.table, to: fk.to }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const checks = comparableChecks(name, String(table.sql));
    result[name] = { columns, indexes, foreignKeys, checks };
  }
  return result;
}

function normalizeDefault(value: unknown) {
  const text = String(value).trim();
  const unwrapped = text.replace(/^\((.*)\)$/s, '$1');
  if (unwrapped === 'true') return '1';
  if (unwrapped === 'false') return '0';
  return unwrapped;
}
