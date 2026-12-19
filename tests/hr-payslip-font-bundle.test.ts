import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('Tamil payslip font is identical in web and Android offline bundles with its redistribution notice', async () => {
  const [web, android, webLicense, androidLicense, publishedLicense] =
    await Promise.all([
      readFile('public/fonts/Lohit-Tamil.ttf'),
      readFile(
        'mobile/android/app/src/main/assets/payslip-fonts/Lohit-Tamil.ttf'
      ),
      readFile('src/styles/fonts/lohit-tamil-OFL.txt', 'utf8'),
      readFile(
        'mobile/android/app/src/main/assets/payslip-fonts/LICENSE-lohit-tamil.txt',
        'utf8'
      ),
      readFile('public/licenses/lohit-tamil-OFL.txt', 'utf8'),
    ]);
  assert.deepEqual(web, android);
  assert.equal(
    createHash('sha256').update(web).digest('hex'),
    '320d0959c0650998cd2e589b3368ad3319a0d106becb81b80c272a01dc48fe14'
  );
  assert.equal(webLicense, androidLicense);
  assert.equal(webLicense, publishedLicense);
  assert.match(webLicense, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(webLicense, /Copyright 2011 Lohit Fonts Project contributors/);
});
