import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const tessRoot = dirname(require.resolve('tesseract.js/package.json'));
const tessRequire = createRequire(join(tessRoot, 'package.json'));
const coreRoot = dirname(tessRequire.resolve('tesseract.js-core/package.json'));
const languageRoot = dirname(
  require.resolve('@tesseract.js-data/eng/package.json')
);
const target = new URL('../public/ocr/', import.meta.url);
await mkdir(new URL('core/', target), { recursive: true });
await mkdir(new URL('lang/', target), { recursive: true });
await copyFile(
  join(tessRoot, 'dist/worker.min.js'),
  new URL('worker.min.js', target)
);
for (const file of await readdir(coreRoot)) {
  if (/\.wasm(\.js)?$/.test(file))
    await copyFile(join(coreRoot, file), new URL(`core/${file}`, target));
}
await copyFile(
  join(languageRoot, '4.0.0/eng.traineddata.gz'),
  new URL('lang/eng.traineddata.gz', target)
);
await copyFile(
  join(coreRoot, 'LICENSE'),
  new URL('LICENSE-tesseract-core.txt', target)
);
await copyFile(
  join(tessRoot, 'LICENSE.md'),
  new URL('LICENSE-tesseract.txt', target)
);
await writeFile(
  new URL('NOTICE.txt', target),
  'Tesseract.js and tesseract.js-core: Apache-2.0. English data: @tesseract.js-data/eng (MIT). Assets served from this application; recognition runs locally in the browser.\n'
);
console.log('Browser OCR worker, WASM and language files prepared locally.');
