import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const languages = ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'];
const readCatalog = (locale: string) =>
  JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as Record<
    string,
    string
  >;
function placeholders(value: string, { formatted = true, java = false } = {}) {
  const named: string[] = [];
  const indexed: string[] = [];
  const ordered: string[] = [];
  const printfSequence: string[] = [];
  // The web uses named %days% tokens as well as Paraglide {name} tokens.
  // Android also uses Java Formatter's positional, precision and width syntax.
  // Do not treat the prose "0% and 100%" as a printf space-flag conversion.
  const flags = java ? '[-#+ 0,(<]*' : '[-#+0,(<]*';
  const pattern = new RegExp(
    `\\{[A-Za-z_][\\w.]*\\}|%[A-Za-z_][\\w.]*%|%(?:\\d+\\$)?${flags}\\d*(?:\\.\\d+)?(?:[tT][HIklMSLNpzZsQBbhAaCYyjmdeRTrDFc]|[bBhHsScCdoxXeEfgGaAn%])`,
    'g'
  );
  for (const match of value.matchAll(pattern)) {
    const token = match[0];
    if (token.startsWith('{') || /^%[A-Za-z_][\w.]*%$/.test(token)) {
      named.push(token);
    } else if (formatted) {
      printfSequence.push(token);
      // Explicit argument numbers may be reordered for another language;
      // implicit arguments (and relative '<' arguments) must retain their order.
      if (/^%\d+\$/.test(token) && !token.includes('<')) indexed.push(token);
      else ordered.push(token);
    }
  }
  // A relative argument refers to the previous conversion, including an
  // explicitly indexed one. Preserve that complete sequence if '<' is used.
  if (printfSequence.some((token) => token.includes('<')))
    return { named: named.sort(), indexed: [], ordered: printfSequence };
  return { named: named.sort(), indexed: indexed.sort(), ordered };
}

test('placeholder audit preserves named tokens, precision and positional argument semantics', () => {
  assert.deepEqual(
    placeholders('%days% / %people% / %items% / %count% / {employee.name}'),
    {
      named: ['%count%', '%days%', '%items%', '%people%', '{employee.name}'],
      indexed: [],
      ordered: [],
    }
  );
  assert.deepEqual(placeholders('%2$03d %1$.2f', { java: true }), {
    named: [],
    indexed: ['%1$.2f', '%2$03d'],
    ordered: [],
  });
  assert.notDeepEqual(placeholders('%1$.2f'), placeholders('%1$f'));
  assert.notDeepEqual(placeholders('%s %d'), placeholders('%d %s'));
  assert.notDeepEqual(
    placeholders('%1$s %<s %2$s', { java: true }),
    placeholders('%2$s %<s %1$s', { java: true })
  );
  assert.notDeepEqual(placeholders('%days%'), placeholders('%day%'));
  assert.deepEqual(placeholders('0% and 100%; 68% confidence'), {
    named: [],
    indexed: [],
    ordered: [],
  });
  assert.deepEqual(placeholders('%%s %1$tY %1$ .2f %<s %n', { java: true }), {
    named: [],
    indexed: [],
    ordered: ['%%', '%1$tY', '%1$ .2f', '%<s', '%n'],
  });
  assert.deepEqual(
    placeholders('68% confidence: %1$s', { java: true, formatted: false }),
    {
      named: [],
      indexed: [],
      ordered: [],
    }
  );
});

test('all eight web catalogs contain every key and retain the same interpolation contract', () => {
  const source = readCatalog('en');
  const expected = Object.keys(source).sort();
  for (const language of languages) {
    const translated = readCatalog(language);
    assert.deepEqual(Object.keys(translated).sort(), expected, language);
    for (const key of expected) {
      const value = translated[key];
      assert.equal(typeof value, 'string', `${language}:${key}`);
      assert.ok(value.trim().length > 0, `${language}:${key} is blank`);
      assert.deepEqual(
        placeholders(value),
        placeholders(source[key]),
        `${language}:${key} changed interpolation`
      );
      assert.doesNotMatch(
        value,
        /__WPH_PARAM_|ZXQ(?:START|END)[A-Z]*QXZ/,
        `${language}:${key} contains an authoring marker`
      );
    }
  }
});

test('English interface messages do not accidentally contain Chinese translations', () => {
  for (const [key, value] of Object.entries(readCatalog('en'))) {
    assert.doesNotMatch(value, /[\u3400-\u9fff]/, key);
  }
});

function androidStrings(language: string) {
  const directory = join(
    'mobile/android/app/src/main/res',
    language === 'en' ? 'values' : `values-${language}`
  );
  const strings = new Map<string, { text: string; formatted: boolean }>();
  for (const filename of readdirSync(directory).filter((f) =>
    f.endsWith('.xml')
  )) {
    const xml = readFileSync(join(directory, filename), 'utf8');
    for (const match of xml.matchAll(
      /<string\s+([^>]*\bname="([^"]+)"[^>]*)>([\s\S]*?)<\/string>/g
    )) {
      assert.ok(!strings.has(match[2]), `${language}: duplicate ${match[2]}`);
      strings.set(match[2], {
        text: match[3],
        formatted: !/\bformatted="false"/.test(match[1]),
      });
    }
  }
  return strings;
}

test('every Android language provides all interface strings, including extracted business labels', () => {
  const source = androidStrings('en');
  assert.ok(source.size > 1500, 'Business labels must be part of the audit');
  for (const language of languages) {
    const translated = androidStrings(language);
    assert.deepEqual(
      [...translated.keys()].sort(),
      [...source.keys()].sort(),
      `${language}: a missing resource would silently fall back to English`
    );
    for (const [name, value] of source) {
      const target = translated.get(name)!;
      assert.ok(target.text.trim().length > 0, `${language}:${name}`);
      assert.equal(
        target.formatted,
        value.formatted,
        `${language}:${name} changed Android formatting mode`
      );
      assert.deepEqual(
        placeholders(target.text, { formatted: target.formatted, java: true }),
        placeholders(value.text, { formatted: value.formatted, java: true }),
        `${language}:${name} changed formatting arguments`
      );
    }
  }
});
