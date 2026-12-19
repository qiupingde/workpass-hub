import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { receiptOcrCandidates } from '../src/lib/receipt-ocr-candidates';
import {
  receiptImageDimensions,
  recognizeReceiptImage,
} from '../src/lib/receipt-ocr-image';

test('receipt images require bounded matching PNG or JPEG headers before decoding', async () => {
  const png = new Uint8Array(
    await readFile('tests/fixtures/receipt-ocr/synthetic-receipt.png')
  );
  assert.deepEqual(receiptImageDimensions(png, 'image/png'), {
    width: 1200,
    height: 650,
  });
  assert.throws(
    () => receiptImageDimensions(png, 'image/jpeg'),
    /INVALID_IMAGE/
  );
  assert.throws(
    () => receiptImageDimensions(png.slice(0, 20), 'image/png'),
    /INVALID_IMAGE/
  );
  const tooLarge = png.slice();
  new DataView(tooLarge.buffer).setUint32(16, 10001);
  assert.throws(
    () => receiptImageDimensions(tooLarge, 'image/png'),
    /IMAGE_DIMENSIONS/
  );
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x64, 0x00, 0xc8, 0x01,
    0x01, 0x11, 0x00, 0xff, 0xda,
  ]);
  assert.deepEqual(receiptImageDimensions(jpeg, 'image/jpeg'), {
    width: 200,
    height: 100,
  });
  assert.throws(
    () => receiptImageDimensions(jpeg.slice(0, 12), 'image/jpeg'),
    /INVALID_IMAGE/
  );
  assert.throws(
    () =>
      receiptImageDimensions(new Uint8Array(3 * 1024 * 1024 + 1), 'image/png'),
    /FILE_SIZE/
  );
});

test('cancelled image decoding releases a late bitmap without starting recognition', async () => {
  const png = new Uint8Array(
    await readFile('tests/fixtures/receipt-ocr/synthetic-receipt.png')
  );
  const windowDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'window'
  );
  const bitmapDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'createImageBitmap'
  );
  let started!: () => void,
    finish!: (value: any) => void,
    closed = false;
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pending = new Promise<any>((resolve) => {
    finish = resolve;
  });
  const create = () => {
    started();
    return pending;
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { createImageBitmap: create },
  });
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: create,
  });
  try {
    const file = {
      size: png.length,
      type: 'image/png',
      arrayBuffer: async () => png.buffer,
    } as unknown as File;
    const controller = new AbortController();
    const result = recognizeReceiptImage(file, controller.signal);
    await startedPromise;
    controller.abort();
    await assert.rejects(result, (error: any) => error.name === 'AbortError');
    finish({
      width: 1200,
      height: 650,
      close: () => {
        closed = true;
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, true);
  } finally {
    if (windowDescriptor)
      Object.defineProperty(globalThis, 'window', windowDescriptor);
    else Reflect.deleteProperty(globalThis, 'window');
    if (bitmapDescriptor)
      Object.defineProperty(globalThis, 'createImageBitmap', bitmapDescriptor);
    else Reflect.deleteProperty(globalThis, 'createImageBitmap');
  }
});

test('only labelled candidates are returned without raw receipt text', () => {
  const result = receiptOcrCandidates(
    'SYNTHETIC SHOP\nDATE: 2030-01-07\nRECEIPT NO: QA-12345\nSUBTOTAL SGD 20.00\nTOTAL SGD 28.50\nVISA 4242 4242 4242 4242'
  );
  assert.deepEqual(result, {
    dates: ['2030-01-07'],
    totals: [{ amount: '28.50', currency: 'SGD' }],
    receiptNumbers: ['QA-12345'],
  });
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC SHOP|4242/);
});

test('ambiguous or invalid dates, amounts and unlabeled numbers are not guessed', () => {
  assert.deepEqual(
    receiptOcrCandidates(
      'DATE: 03/04/2030\nDATE: 2030-02-30\nEXPIRY DATE: 2030-01-01\nSUBTOTAL SGD 42.00\nTOTAL SGD 1,234\nTOTAL SGD 1.234\nCHANGE SGD 9.00\nTOTAL FOO 5.00\nCARD 12345678'
    ),
    { dates: [], totals: [], receiptNumbers: [] }
  );
  assert.throws(
    () => receiptOcrCandidates('x'.repeat(20_001)),
    /OCR_TEXT_TOO_LONG/
  );
});

test('clearly formatted totals retain multiple distinct choices without assuming one is correct', () => {
  const result = receiptOcrCandidates(
    'TOTAL SGD 1,234.50\nTOTAL SGD 1,234.50\nAMOUNT DUE EUR 1.234,50\nTOTAL 28,50\nGRAND TOTAL JPY 1500\nTOTAL SGD 0.00'
  );
  assert.deepEqual(result.totals, [
    { amount: '1234.50', currency: 'SGD' },
    { amount: '1234.50', currency: 'EUR' },
    { amount: '28.50' },
    { amount: '1500', currency: 'JPY' },
  ]);
});

test('only unambiguous numeric dates are normalized', () => {
  const result = receiptOcrCandidates(
    'DATE: 13/04/2030\nTRANSACTION DATE: 04/13/2030\nDATE: 03/04/2030\nDATE: 31/02/2030\nTOTAL DUE SGD 20.50'
  );
  assert.deepEqual(result.dates, ['2030-04-13']);
  assert.deepEqual(result.totals, [{ amount: '20.50', currency: 'SGD' }]);
});

test(
  'bundled offline Tesseract recognizes one synthetic receipt into unconfirmed candidates',
  { timeout: 60_000 },
  async () => {
    const require = createRequire(import.meta.url);
    const languageRoot = dirname(
      require.resolve('@tesseract.js-data/eng/package.json')
    );
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await createWorker('eng', 1, {
      langPath: join(languageRoot, '4.0.0'),
      cacheMethod: 'none',
      gzip: true,
      logger: () => {},
    });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      const result = await worker.recognize(
        'tests/fixtures/receipt-ocr/synthetic-receipt.png'
      );
      assert.deepEqual(receiptOcrCandidates(result.data.text), {
        dates: ['2030-01-07'],
        totals: [{ amount: '28.50', currency: 'SGD' }],
        receiptNumbers: ['QA-12345'],
      });
    } finally {
      await worker.terminate();
    }
  }
);
