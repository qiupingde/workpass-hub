import { ZodError } from 'zod';
import { AtomicGuardError } from '@/core/db/atomic';
import { ClaimError } from '@/modules/hr/claims/types';

import { errorResponse } from './http';

/** Atomic guard failures are confirmed rollbacks, never uncertain writes. */
export function claimErrorResponse(error: unknown, request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (error instanceof ZodError) {
    const message = error.issues.some(i => i.message === 'FUTURE_EXPENSE_DATE')
      ? 'FUTURE_EXPENSE_DATE'
      : error.issues.some(i => i.path.at(-1) === 'originalCents') ? 'INVALID_AMOUNT' : null;
    if (message) return Response.json({code: -1, message}, {status: 400, headers});
  }
  if (error instanceof ClaimError)
    return Response.json(
      { code: -1, message: error.code },
      { status: error.status, headers }
    );
  if (error instanceof AtomicGuardError)
    return Response.json(
      { code: -1, message: 'CLAIM_STATE_CHANGED' },
      { status: 409, headers }
    );
  return errorResponse(error, request);
}
