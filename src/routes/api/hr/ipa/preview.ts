import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  readForm,
} from '@/server/hr/http';
import {
  assertOnboardingSourceCurrent,
  downloadOnboardingFile,
} from '@/server/hr/onboarding-files';
import {
  extractPdfText,
  validateFile,
  validateFileSignature,
} from '@/server/hr/pdf';

import {
  assertCurrentContext,
  assertPermission,
  getContext,
} from '@/modules/hr/core';
import { parseIpaText } from '@/modules/hr/ipa-parser';
import { respData } from '@/lib/resp';

async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const form = await readForm(request);
    const ctx = await getContext(user.id, String(form.get('companyId') || ''));
    assertPermission(ctx, 'person.write');
    assertPermission(ctx, 'documents.write');
    const draftId = form.get('draftId');
    const slot = form.get('slot');
    if (slot && slot !== 'primary' && slot !== 'secondary')
      throw new HttpError('Invalid source slot.');
    let bytes: Uint8Array;
    let capturedSourceId: string | null = null;
    let capturedSourceHash: string | null = null;
    if (typeof draftId === 'string' && draftId && !form.has('file')) {
      const source = await downloadOnboardingFile(
        ctx,
        draftId,
        slot === 'secondary' ? 'secondary' : 'primary'
      );
      if (source.headers.get('content-type') !== 'application/pdf')
        throw new HttpError('The saved source is not a PDF.');
      capturedSourceId = source.headers.get('X-WorkPass-Onboarding-Source');
      capturedSourceHash = source.headers.get('X-WorkPass-Onboarding-SHA256');
      if (!capturedSourceId || !capturedSourceHash)
        throw new HttpError(
          'Source file unavailable. Restore its backup.',
          409
        );
      bytes = new Uint8Array(await source.arrayBuffer());
    } else {
      if (form.getAll('file').length !== 1)
        throw new HttpError('Upload exactly one PDF.');
      const file = form.get('file');
      if (!validateFile(file, true)) throw new HttpError('Invalid file.');
      bytes = new Uint8Array(await file.arrayBuffer());
    }
    validateFileSignature(bytes, 'application/pdf');
    const result = parseIpaText(await extractPdfText(bytes));
    if (typeof draftId === 'string' && capturedSourceId && capturedSourceHash)
      await assertOnboardingSourceCurrent(
        ctx,
        draftId,
        slot === 'secondary' ? 'secondary' : 'primary',
        capturedSourceId,
        { sha256: capturedSourceHash }
      );
    await assertCurrentContext(ctx);
    return respData(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/ipa/preview')({
  server: { handlers: { POST } },
});
