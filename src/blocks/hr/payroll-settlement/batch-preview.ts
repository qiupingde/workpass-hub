import type {
  PayrollWindowInput,
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '@/config/hr/payroll-windows';
import { ApiError } from '@/lib/api-client';

import type { BatchPerson } from './batch-person-identity';
import { initialWindowIntent } from './window-validation';

export const MAX_BATCH_PREVIEW = 10;
export type BatchPreviewPerson = BatchPerson;
export type BatchPreviewRow =
  | {
      person: BatchPreviewPerson;
      state: 'checked';
      value: PayrollWindowsPreview;
    }
  | { person: BatchPreviewPerson; state: 'needs_review'; reason?: string }
  | { person: BatchPreviewPerson; state: 'not_checked' };

/** Read-only serial previews. A permission/network/invalid response stops the rest. */
export async function runBatchPreviews(
  people: BatchPreviewPerson[],
  window: PayrollWindowInput,
  read: (
    intent: PayrollWindowsIntent,
    signal: AbortSignal
  ) => Promise<PayrollWindowsPreview>,
  verifyAccess: (signal: AbortSignal) => Promise<boolean>,
  signal: AbortSignal,
  onRow: (row: BatchPreviewRow) => void
) {
  if (
    !people.length ||
    people.length > MAX_BATCH_PREVIEW ||
    new Set(people.map((p) => p.personId)).size !== people.length ||
    people.some((p) => !p.personId)
  )
    throw new Error('Invalid batch selection');
  let stopped = false;
  for (const person of people) {
    if (signal.aborted) return;
    if (stopped) {
      onRow({ person, state: 'not_checked' });
      continue;
    }
    try {
      const intent = {
        ...initialWindowIntent({
          personId: person.personId,
          startOn: window.startOn,
          endOn: window.endOn,
        }),
        window: { ...window },
      };
      const value = await read(intent, signal);
      if (signal.aborted) return;
      const time = value.unapprovedTime;
      if (
        value.representation !== 'payroll_windows_v2' ||
        value.personId !== person.personId ||
        value.period?.startOn !== window.startOn ||
        value.period?.endOn !== window.endOn ||
        value.period?.postingMonth !== window.postingMonth ||
        value.period?.scheduledPayOn !== window.scheduledPayOn ||
        value.period?.fixedAllowancePosting !== window.fixedAllowancePosting ||
        !['ready', 'blocked'].includes(value.status) ||
        value.sourceCurrent !== true ||
        typeof value.canCreate !== 'boolean' ||
        !Array.isArray(value.issues) ||
        value.issues.some((issue) => typeof issue.code !== 'string') ||
        (value.status === 'blocked' && value.totals !== null) ||
        (value.status === 'ready' &&
          (!value.totals ||
            value.totals.currency !== 'SGD' ||
            !Number.isSafeInteger(value.totals.netCents))) ||
        (time != null &&
          (![time.draft, time.submitted, time.rejected, time.other].every(
            (n) => Number.isSafeInteger(n) && n >= 0
          ) ||
            !Number.isSafeInteger(
              time.draft + time.submitted + time.rejected + time.other
            )))
      )
        throw new Error('Invalid preview response');
      onRow({ person, state: 'checked', value });
    } catch (error) {
      if (signal.aborted) return;
      // Do not leave earlier financial results visible after lost access.
      if (
        error instanceof ApiError &&
        [401, 403, 404].includes(error.httpStatus ?? 0)
      )
        throw error;
      if (
        error instanceof ApiError &&
        error.responseValidated &&
        error.httpStatus === 409
      ) {
        // A 409 may also mean membership changed during the request. Check
        // current permissions before retaining prior results or continuing.
        if (!(await verifyAccess(signal)))
          // A successfully decoded current configuration denied access.
          // Trigger the same parent revalidation as a validated 403 response.
          throw new ApiError(
            -1,
            'Access changed',
            undefined,
            403,
            undefined,
            true
          );
        if (signal.aborted) return;
        // The HR API returns localized, server-filtered error messages. Only
        // retain a bounded validated response after current access is checked.
        const reason = error.message.trim();
        onRow({
          person,
          state: 'needs_review',
          ...(reason && reason.length <= 500 ? { reason } : {}),
        });
      } else {
        stopped = true;
        onRow({ person, state: 'not_checked' });
      }
    }
  }
}
