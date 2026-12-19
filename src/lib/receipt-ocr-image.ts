import type { Worker } from 'tesseract.js';

import { receiptOcrCandidates } from './receipt-ocr-candidates';

const maxBytes = 3 * 1024 * 1024;
const maxPixels = 24_000_000;
const maxDimension = 10_000;
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const jpegSof = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/** Inspect bounded headers before asking a browser to decode compressed pixels. */
export function receiptImageDimensions(
  bytes: Uint8Array,
  mime: string
): { width: number; height: number } {
  if (!bytes.length || bytes.length > maxBytes)
    throw new Error('RECEIPT_OCR_FILE_SIZE');
  let width = 0,
    height = 0;
  if (mime === 'image/png' && pngSignature.every((b, i) => bytes[i] === b)) {
    if (
      bytes.length < 33 ||
      new TextDecoder().decode(bytes.slice(12, 16)) !== 'IHDR'
    )
      throw new Error('RECEIPT_OCR_INVALID_IMAGE');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(8) !== 13) throw new Error('RECEIPT_OCR_INVALID_IMAGE');
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (mime === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2,
      frames = 0,
      sawScan = false;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff)
        throw new Error('RECEIPT_OCR_INVALID_IMAGE');
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda) {
        sawScan = true;
        break;
      }
      if (
        marker === undefined ||
        marker === 0xd9 ||
        marker === 0xd8 ||
        marker === 0x00
      )
        throw new Error('RECEIPT_OCR_INVALID_IMAGE');
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length)
        throw new Error('RECEIPT_OCR_INVALID_IMAGE');
      const length = bytes[offset] * 256 + bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length)
        throw new Error('RECEIPT_OCR_INVALID_IMAGE');
      if (jpegSof.has(marker)) {
        if (length < 8 || ++frames > 1)
          throw new Error('RECEIPT_OCR_INVALID_IMAGE');
        height = bytes[offset + 3] * 256 + bytes[offset + 4];
        width = bytes[offset + 5] * 256 + bytes[offset + 6];
      }
      offset += length;
    }
    if (!sawScan || frames !== 1) throw new Error('RECEIPT_OCR_INVALID_IMAGE');
  } else throw new Error('RECEIPT_OCR_INVALID_IMAGE');
  if (
    width < 40 ||
    height < 40 ||
    width > maxDimension ||
    height > maxDimension ||
    width * height > maxPixels
  )
    throw new Error('RECEIPT_OCR_IMAGE_DIMENSIONS');
  return { width, height };
}

function aborted() {
  return new DOMException('Recognition cancelled', 'AbortError');
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      signal.removeEventListener('abort', cancel);
      reject(aborted());
    };
    promise.then(
      (value) => {
        signal.removeEventListener('abort', cancel);
        signal.aborted ? reject(aborted()) : resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', cancel);
        reject(error);
      }
    );
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
}

/**
 * Browser-local OCR foundation, not a trusted server recognition job. The
 * caller must treat results and image hash as untrusted, require confirmation,
 * and bind any later server workflow to the stored private attachment.
 */
export async function recognizeReceiptImage(file: File, signal?: AbortSignal) {
  if (
    typeof window === 'undefined' ||
    !window.createImageBitmap ||
    !globalThis.crypto?.subtle
  )
    throw new Error('RECEIPT_OCR_BROWSER_UNAVAILABLE');
  if (signal?.aborted) throw aborted();
  if (!file.size || file.size > maxBytes)
    throw new Error('RECEIPT_OCR_FILE_SIZE');
  if (!['image/png', 'image/jpeg'].includes(file.type))
    throw new Error('RECEIPT_OCR_INVALID_IMAGE');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) controller.abort();
  let worker: Worker | undefined,
    bitmap: ImageBitmap | undefined,
    canvas: HTMLCanvasElement | undefined,
    disposed = false,
    terminated = false,
    timedOut = false;
  const terminate = async () => {
    if (worker && !terminated) {
      terminated = true;
      await worker.terminate().catch(() => undefined);
    }
  };
  const onAbort = () => {
    void terminate();
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 120_000);
  try {
    const bytes = new Uint8Array(
      await abortable(file.arrayBuffer(), controller.signal)
    );
    const dimensions = receiptImageDimensions(bytes, file.type);
    const digest = new Uint8Array(
      await abortable(crypto.subtle.digest('SHA-256', bytes), controller.signal)
    );
    const sha256 = Array.from(digest, (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
    const pendingBitmap = createImageBitmap(file, {
      imageOrientation: 'from-image',
    }).then((result) => {
      if (controller.signal.aborted || disposed) {
        result.close();
        throw aborted();
      }
      return result;
    });
    bitmap = await abortable(pendingBitmap, controller.signal);
    if (
      !(
        (bitmap.width === dimensions.width &&
          bitmap.height === dimensions.height) ||
        (bitmap.width === dimensions.height &&
          bitmap.height === dimensions.width)
      )
    )
      throw new Error('RECEIPT_OCR_INVALID_IMAGE');
    canvas = document.createElement('canvas');
    const scale = Math.min(1, 3200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('RECEIPT_OCR_BROWSER_UNAVAILABLE');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { createWorker, PSM } = await abortable(
      import('tesseract.js'),
      controller.signal
    );
    const origin = window.location.origin;
    const pendingWorker = createWorker('eng', 1, {
      workerPath: `${origin}/ocr/worker.min.js`,
      corePath: `${origin}/ocr/core`,
      langPath: `${origin}/ocr/lang`,
      workerBlobURL: false,
      gzip: true,
      logger: () => {},
      errorHandler: () => {},
    }).then(async (created) => {
      worker = created;
      if (disposed || controller.signal.aborted) {
        await terminate();
        throw aborted();
      }
      return created;
    });
    worker = await abortable(pendingWorker, controller.signal);
    await abortable(
      worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }),
      controller.signal
    );
    const result = await abortable(
      worker.recognize(canvas, {}, { text: true }),
      controller.signal
    );
    return { sha256, candidates: receiptOcrCandidates(result.data.text) };
  } catch (error) {
    if (timedOut) throw new Error('RECEIPT_OCR_TIMEOUT');
    if (controller.signal.aborted) throw aborted();
    if (
      error instanceof Error &&
      [
        'RECEIPT_OCR_FILE_SIZE',
        'RECEIPT_OCR_INVALID_IMAGE',
        'RECEIPT_OCR_IMAGE_DIMENSIONS',
        'RECEIPT_OCR_BROWSER_UNAVAILABLE',
        'OCR_TEXT_TOO_LONG',
      ].includes(error.message)
    )
      throw error;
    // Never expose worker/runtime diagnostics that could contain local data.
    throw new Error('RECEIPT_OCR_FAILED');
  } finally {
    disposed = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', onAbort);
    await terminate();
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
