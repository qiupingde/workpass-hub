import { createHash } from 'node:crypto';

import { HttpError } from './http';
import { validateFileSignature } from './pdf';
import { readPrivateFile } from './private-files';

/** The metadata was captured at upload; verify the actual retained original before use. */
export async function readVerifiedOnboardingSource(file: {
  storageKey: string;
  size: number;
  sha256: string;
  mime: string;
}) {
  const bytes = await readPrivateFile(file.storageKey).catch(() => {
    throw new HttpError('Source file unavailable. Restore its backup.', 404);
  });
  if (
    bytes.length !== file.size ||
    createHash('sha256').update(bytes).digest('hex') !== file.sha256
  )
    throw new HttpError(
      'Source file integrity check failed. Review or restore the original.',
      409
    );
  try {
    validateFileSignature(bytes, file.mime);
  } catch {
    throw new HttpError(
      'Source file integrity check failed. Review or restore the original.',
      409
    );
  }
  return bytes;
}
