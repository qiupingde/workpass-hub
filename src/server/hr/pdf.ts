import { getResolvedPDFJS } from 'unpdf';

import { HttpError } from './http';

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getResolvedPDFJS();
  const task = pdf.getDocument({
    data: bytes,
    useSystemFonts: false,
    stopAtErrors: true,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > 30)
      throw new HttpError('最多支持 30 页 PDF。 / Maximum 30 PDF pages.');
    let result = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const text = await page.getTextContent();
      result +=
        text.items
          .map((item) =>
            'str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''
          )
          .join('') + '\n';
      if (result.length > 250000)
        throw new HttpError('PDF 文本过长。 / PDF text is too long.');
      page.cleanup();
    }
    if (result.trim().length < 80)
      throw new HttpError(
        '未找到可提取文字，请使用文字型 IPA PDF；扫描件可以保存为附件并人工建档。 / No extractable text; save scanned files as attachments and enter the details manually.'
      );
    return result;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error(
      '[hr/pdf]',
      e instanceof Error ? e.message : 'PDF decoding failed'
    );
    throw new HttpError(
      '无法读取 PDF，请检查文件是否损坏或加密。 / Cannot read this PDF; check that it is not damaged or password protected.'
    );
  } finally {
    await task.destroy();
  }
}
export function validateFile(
  file: FormDataEntryValue | null,
  pdfOnly = false
): file is File {
  if (!file || typeof file === 'string')
    throw new HttpError('请选择文件。 / Select a file.');
  if (file.size === 0 || file.size > 8 * 1024 * 1024)
    throw new HttpError(
      '文件必须小于 8 MB。 / File must be between 1 byte and 8 MB.'
    );
  if (
    !(
      pdfOnly
        ? ['application/pdf']
        : ['application/pdf', 'image/png', 'image/jpeg']
    ).includes(file.type)
  )
    throw new HttpError(
      '支持 PDF、PNG、JPEG 文件。 / Supported: PDF, PNG, JPEG.'
    );
  return true;
}
export function validateFileSignature(bytes: Uint8Array, mime: string) {
  const match =
    mime === 'application/pdf'
      ? new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-'
      : mime === 'image/png'
        ? [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)
        : mime === 'image/jpeg' &&
          bytes[0] === 255 &&
          bytes[1] === 216 &&
          bytes[2] === 255;
  if (!match)
    throw new HttpError(
      '文件内容与文件类型不匹配。 / File content does not match its type.'
    );
}
