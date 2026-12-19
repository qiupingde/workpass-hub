// Receipt bytes remain private to the current authenticated same-origin session.
// The server authorizes the tenant/request/file and verifies encrypted storage integrity.
const maxBytes = 3 * 1024 * 1024;
const imageTypes = new Set(['image/jpeg', 'image/png']);

export async function readClaimReceiptImage(input: {
  companyId: string;
  requestId: string;
  attachmentId: string;
  mimeType: string;
  signal: AbortSignal;
}): Promise<Blob> {
  const { companyId, requestId, attachmentId, mimeType, signal } = input;
  if (!imageTypes.has(mimeType)) throw new Error('INVALID_RECEIPT_IMAGE');
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const url =
    '/api/hr/claim-receipts?' +
    new URLSearchParams({ companyId, requestId, id: attachmentId });
  const response = await fetch(url, {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
  });
  const type = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  const length = response.headers.get('content-length');
  if (
    !response.ok ||
    type !== mimeType ||
    (length && /^\d+$/.test(length) && Number(length) > maxBytes) ||
    !response.body
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('INVALID_RECEIPT_IMAGE');
  }
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    for (;;) {
      const part = await reader.read();
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) throw new Error('INVALID_RECEIPT_IMAGE');
      chunks.push(part.value);
    }
    if (!bytes) throw new Error('INVALID_RECEIPT_IMAGE');
    return new Blob(
      chunks.map((chunk) => new Uint8Array(chunk)),
      { type: mimeType }
    );
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
