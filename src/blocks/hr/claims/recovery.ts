import { z } from 'zod';

const upload = z.object({
  uploadToken: z.uuid(),
  mimeType: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  bytes: z
    .number()
    .int()
    .min(1)
    .max(3 * 1024 * 1024),
  createdAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
});
const response = z
  .object({ items: z.array(upload).max(20) })
  .superRefine((value, ctx) => {
    if (
      new Set(value.items.map((item) => item.uploadToken)).size !==
      value.items.length
    )
      ctx.addIssue({ code: 'custom', message: 'duplicate upload token' });
  });
export type RecoverableUpload = z.infer<typeof upload>;
export function parseRecoverableUploads(value: unknown): RecoverableUpload[] {
  return response.parse(value).items;
}

/** A failed, loading or stale recovery query must never enable submission. */
export function recoveryAllowsNewWork(input: {
  success: boolean;
  fetching: boolean;
  count: number;
  unassociated: boolean;
  staged: boolean;
}): boolean {
  return (
    input.success &&
    !input.fetching &&
    input.count === 0 &&
    !input.unassociated &&
    !input.staged
  );
}

export function recoveryQueryKey(
  userId: string,
  sessionId: string,
  companyId: string,
  requestId: string,
  version: number
) {
  return [
    'claim-unlinked-uploads',
    userId,
    sessionId,
    companyId,
    requestId,
    version,
  ] as const;
}
