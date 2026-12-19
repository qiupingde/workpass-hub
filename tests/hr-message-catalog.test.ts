import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile } from '@inlang/paraglide-js';

import { hrEventMessageKey } from '../src/lib/hr-display';

const root = fileURLToPath(new URL('..', import.meta.url));
type Catalog = Record<string, string>;
const catalogs = Object.fromEntries(
  await Promise.all(
    ['en', 'zh'].map(async (locale) => [
      locale,
      JSON.parse(
        await readFile(join(root, 'messages', locale + '.json'), 'utf8')
      ) as Catalog,
    ])
  )
) as Record<'en' | 'zh', Catalog>;
const hrKeys = (catalog: Catalog) =>
  Object.keys(catalog)
    .filter((key) => key.startsWith('hr.'))
    .sort();

// Paraglide's generated module name replaces punctuation and folds case,
// appending the uppercase count. The compile test below is the authoritative
// check if a future compiler release changes that naming convention.
const moduleName = (key: string) => {
  const upperCount = key.match(/[A-Z]/g)?.length ?? 0;
  return (
    key.toLowerCase().replace(/[^a-z0-9_]/g, '_') +
    (upperCount ? String(upperCount) : '')
  );
};
const collisions = (keys: string[]) => {
  const byModule = new Map<string, string[]>();
  for (const key of keys) {
    const normalized = moduleName(key);
    byModule.set(normalized, [...(byModule.get(normalized) ?? []), key]);
  }
  return [...byModule.values()].filter(
    (group) => group.length > 1 && group.some((key) => key.startsWith('hr.'))
  );
};

test('HR catalogs have matching locales and no generated module collisions', () => {
  assert.deepEqual(hrKeys(catalogs.en), hrKeys(catalogs.zh));
  for (const locale of ['en', 'zh'] as const)
    assert.deepEqual(
      collisions(Object.keys(catalogs[locale])),
      [],
      `${locale}: distinct message keys must not overwrite one generated module`
    );

  // Preserve regressions for separator and equal-uppercase-count collisions.
  assert.equal(
    collisions(['hr.event.document_uploaded', 'hr.event.document.uploaded'])
      .length,
    1
  );
  assert.equal(collisions(['hr.sampleAb', 'hr.sampleaB']).length, 1);
});

test(
  'fresh Paraglide generation exports and renders every HR key in both languages',
  { timeout: 120_000 },
  async (t) => {
    // Generate independently of the dev server/build. A stale checked-out bundle
    // must never make a new catalog key look healthy or hide an overwritten export.
    const directory = await mkdtemp(join(tmpdir(), 'workpass-hr-i18n-'));
    try {
      await writeFile(join(directory, 'package.json'), '{"type":"module"}');
      await symlink(
        join(root, 'node_modules'),
        join(directory, 'node_modules'),
        'dir'
      );
      const outdir = join(directory, 'paraglide');
      await compile({
        project: join(root, 'project.inlang'),
        outdir,
        outputStructure: 'message-modules',
        strategy: ['globalVariable'],
      });
      const { m } = await import(
        pathToFileURL(join(outdir, 'messages.js')).href
      );
      for (const locale of ['en', 'zh'] as const) {
        for (const key of hrKeys(catalogs[locale])) {
          assert.equal(
            typeof m[key],
            'function',
            `${locale}: missing generated export ${key}`
          );
          const source = catalogs[locale][key];
          const inputs = Object.fromEntries(
            [...source.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map(
              (match) => [match[1], 'example']
            )
          );
          const rendered = m[key](inputs, { locale });
          assert.equal(
            typeof rendered,
            'string',
            `${locale}: ${key} did not render`
          );
          assert.ok(rendered.trim(), `${locale}: ${key} rendered empty text`);
          assert.notEqual(
            rendered,
            key,
            `${locale}: ${key} fell back to its raw key`
          );
          assert.equal(
            rendered,
            source.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, 'example'),
            `${locale}: ${key} rendered another locale or the wrong overwritten message`
          );
        }
        for (const [alias, canonical] of [
          ['document.uploaded', 'document_uploaded'],
          ['application.transition', 'application_transition'],
        ]) {
          const key = hrEventMessageKey(alias);
          assert.equal(key, 'hr.event.' + canonical);
          assert.equal(m[key]({}, { locale }), catalogs[locale][key]);
        }
      }
      t.diagnostic(
        `Verified ${hrKeys(catalogs.en).length} generated HR exports in en and zh.`
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
);
