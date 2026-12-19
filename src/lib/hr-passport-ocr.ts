import type { Worker as OcrWorker } from 'tesseract.js';

import { parsePassportMrz } from './hr-passport-mrz';

export interface PassportOcrProgress {
  progress: number;
  status: string;
}
const MAX_BYTES = 8 * 1024 * 1024;

export async function validatePassportImage(file: File) {
  if (!['image/png', 'image/jpeg'].includes(file.type))
    throw new Error(
      '请使用 PNG 或 JPEG 护照照片。 / Use a PNG or JPEG passport image.'
    );
  if (file.size === 0 || file.size > MAX_BYTES)
    throw new Error(
      '图片须大于 0 且不超过 8 MB。 / Image must be non-empty and at most 8 MB.'
    );
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every(
    (b, i) => header[i] === b
  );
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  if (file.type === 'image/png' ? !png : !jpeg)
    throw new Error(
      '图片内容与文件类型不符，请重新导出照片。 / Image signature does not match the selected file type.'
    );
}

function abortError() {
  return new DOMException('识别已取消 / Recognition cancelled', 'AbortError');
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => {
      signal.removeEventListener('abort', cancel);
      reject(abortError());
    };
    promise.then(
      (value) => {
        signal.removeEventListener('abort', cancel);
        if (signal.aborted) reject(abortError());
        else resolve(value);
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

async function loadImage(file: File, signal: AbortSignal) {
  if ('createImageBitmap' in window) {
    const pending = createImageBitmap(file, {
      imageOrientation: 'from-image',
    }).then((bitmap) => {
      if (signal.aborted) {
        bitmap.close();
        throw abortError();
      }
      return bitmap;
    });
    const bitmap = await abortable(pending, signal);
    return {
      image: bitmap as CanvasImageSource,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () =>
        reject(new Error('无法读取图片 / Unable to decode image'));
      image.src = url;
    });
    await abortable(loaded, signal);
    return {
      image: image as CanvasImageSource,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => {
        image.src = '';
        URL.revokeObjectURL(url);
      },
    };
  } catch (error) {
    image.src = '';
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Local image processing only. Worker, WASM and English MRZ model load from
 * same-origin /ocr assets; this function never uploads images or OCR text. */
export async function recognizePassportImage(
  file: File,
  onProgress?: (event: PassportOcrProgress) => void,
  signal?: AbortSignal
): Promise<{ text: string }> {
  if (typeof window === 'undefined' || typeof document === 'undefined')
    throw new Error('护照识别需要浏览器 / Passport OCR requires a browser');
  if (signal?.aborted) throw abortError();
  await validatePassportImage(file);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) controller.abort();
  let worker: OcrWorker | undefined;
  let disposed = false,
    terminated = false,
    timedOut = false,
    reported = 0,
    fullPass = false;
  let image: Awaited<ReturnType<typeof loadImage>> | undefined;
  let canvas: HTMLCanvasElement | undefined;
  const report = (status: string, progress: number) => {
    if (controller.signal.aborted || disposed) return;
    reported = Math.max(reported, Math.min(1, Math.max(0, progress)));
    onProgress?.({ status, progress: reported });
  };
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
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 120000);
  try {
    report('preparing', 0.01);
    image = await loadImage(file, controller.signal);
    if (
      image.width < 200 ||
      image.height < 100 ||
      image.width > 12000 ||
      image.height > 12000 ||
      image.width * image.height > 32_000_000
    )
      throw new Error(
        '图片尺寸不适合识别，请使用清晰的护照资料页（200 像素以上，32 MP 以下）。 / Use a clear passport data page between 200 pixels wide and 32 megapixels.'
      );
    const scale = Math.min(
      3200 / Math.max(image.width, image.height),
      Math.max(1, Math.min(2, 1800 / image.width))
    );
    canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d');
    if (!context)
      throw new Error('浏览器不支持图片处理 / Browser canvas is unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image.image, 0, 0, canvas.width, canvas.height);
    const { createWorker, PSM } = await abortable(
      import('tesseract.js'),
      controller.signal
    );
    const origin = window.location.origin;
    const pending = createWorker('eng', 1, {
      workerPath: `${origin}/ocr/worker.min.js`,
      corePath: `${origin}/ocr/core`,
      langPath: `${origin}/ocr/lang`,
      workerBlobURL: false,
      gzip: true,
      logger: (event) =>
        report(
          event.status,
          event.status === 'recognizing text'
            ? (fullPass ? 0.56 : 0.16) + (event.progress || 0) * 0.38
            : Math.min(0.15, 0.02 + (event.progress || 0) * 0.12)
        ),
      errorHandler: () => undefined,
    }).then(async (created) => {
      worker = created;
      // createWorker exposes the handle after initialization; cancelled startup
      // still disposes that handle as soon as the SDK returns it.
      if (disposed || controller.signal.aborted) {
        await terminate();
        throw abortError();
      }
      return created;
    });
    worker = await abortable(pending, controller.signal);
    await abortable(
      worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<',
        preserve_interword_spaces: '0',
        user_defined_dpi: '300',
      }),
      controller.signal
    );
    const top = Math.floor(canvas.height * 0.65);
    const cropped = await abortable(
      worker.recognize(
        canvas,
        {
          rectangle: {
            left: 0,
            top,
            width: canvas.width,
            height: canvas.height - top,
          },
        },
        { text: true }
      ),
      controller.signal
    );
    let text = cropped.data.text;
    const first = parsePassportMrz(text);
    if (!first.checksValid) {
      fullPass = true;
      report('retry-full-image', 0.56);
      await abortable(
        worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }),
        controller.signal
      );
      const full = await abortable(
        worker.recognize(canvas, {}, { text: true }),
        controller.signal
      );
      const second = parsePassportMrz(full.data.text);
      const score = (parsed: ReturnType<typeof parsePassportMrz>) =>
        (parsed.formatValid ? 10 : 0) +
        Object.values(parsed.checks).filter((check) => check.valid === true)
          .length;
      if (score(second) > score(first) || !text.trim()) text = full.data.text;
    }
    report('complete', 1);
    return { text };
  } catch (error) {
    if (timedOut)
      throw new Error(
        '识别超时，可重新裁剪清晰的 MRZ 或手动输入。 / OCR timed out; crop the MRZ more closely or enter it manually.'
      );
    if (controller.signal.aborted) throw abortError();
    throw error;
  } finally {
    disposed = true;
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', onAbort);
    await terminate();
    image?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
