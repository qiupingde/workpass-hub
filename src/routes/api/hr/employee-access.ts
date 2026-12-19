import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { AtomicGuardError } from '@/core/db/atomic';
import { getContext } from '@/modules/hr/core';
import {
  employeeAccessSessionError,
  recheckEmployeeAccessRead,
} from '@/modules/hr/core/employee-access-session';
import {
  cancelEmployeeIssue,
  readEmployeeIssueReceipt,
} from '@/modules/hr/core/employee-issue-recovery';
import {
  configureEmployeeLogin,
  employeeAccessPerson,
  employeeAccessSummary,
  employeeLoginSettings,
  issueEmployeeLogin,
  resetEmployeeLogin,
  searchEmployeeAccessPeople,
  setEmployeePayslipAccess,
  setUnboundPersonPayslipAccess,
  unboundPersonPayslipAccess,
} from '@/modules/hr/core/employee-login';
import {
  cancelEmployeeReset,
  readEmployeeResetReceipt,
} from '@/modules/hr/core/employee-reset-recovery';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const ctx = await getContext(
      user.id,
      new URL(request.url).searchParams.get('companyId') ?? ''
    );
    const personId = new URL(request.url).searchParams.get(
      'unboundPayslipPersonId'
    );
    const search = new URL(request.url).searchParams.get('peopleSearch');
    const view = new URL(request.url).searchParams.get('view');
    if (
      (search !== null && personId !== null) ||
      (view !== null && (search !== null || personId !== null))
    )
      throw new HttpError('Invalid query.');
    const data =
      view === 'summary'
        ? await employeeAccessSummary(ctx)
        : view === 'person'
          ? await employeeAccessPerson(
              ctx,
              new URL(request.url).searchParams.get('personId') ?? ''
            )
          : view !== null
            ? (() => {
                throw new HttpError('Invalid query.');
              })()
            : search !== null
              ? await searchEmployeeAccessPeople(
                  ctx,
                  search,
                  new URL(request.url).searchParams.get('peoplePage') ?? 1
                )
              : personId !== null
                ? await unboundPersonPayslipAccess(ctx, personId)
                : await employeeLoginSettings(ctx);
    await recheckEmployeeAccessRead(ctx, sessionId);
    return respData(data, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(
      e instanceof AtomicGuardError && e.message === employeeAccessSessionError
        ? new HttpError('Please sign in.', 401)
        : e,
      request
    );
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const input = z
      .object({
        companyId: z.string().min(1).max(100),
        expectedSessionId: z.string().min(1).max(200).optional(),
        action: z.enum([
          'configure',
          'issue',
          'reset',
          'payslipAccess',
          'unboundPayslipAccess',
          'issueReceipt',
          'cancelIssue',
          'resetReceipt',
          'cancelReset',
        ]),
        data: z.unknown(),
      })
      .strict()
      .parse(
        JSON.parse(new TextDecoder().decode(await limitedBody(request, 8192)))
      );
    const protectedIssue =
      (input.action === 'issue' || input.action === 'reset') &&
      !!input.data &&
      typeof input.data === 'object' &&
      'idempotencyKey' in input.data;
    if (
      ((protectedIssue ||
        input.action === 'issueReceipt' ||
        input.action === 'cancelIssue' ||
        input.action === 'resetReceipt' ||
        input.action === 'cancelReset') &&
        input.expectedSessionId !== sessionId) ||
      (input.expectedSessionId !== undefined &&
        input.expectedSessionId !== sessionId)
    )
      throw new HttpError('Please sign in.', 401);
    const ctx = await getContext(user.id, input.companyId);
    if (input.action === 'resetReceipt' || input.action === 'cancelReset') {
      const result =
        input.action === 'resetReceipt'
          ? await readEmployeeResetReceipt(ctx, input.data, sessionId)
          : await cancelEmployeeReset(ctx, input.data, sessionId);
      const safe =
        result.status === 'reset'
          ? { status: result.status, result: result.result }
          : result;
      return respData(safe, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    if (input.action === 'issueReceipt' || input.action === 'cancelIssue') {
      const result =
        input.action === 'issueReceipt'
          ? await readEmployeeIssueReceipt(ctx, input.data, sessionId)
          : await cancelEmployeeIssue(ctx, input.data, sessionId);
      const safe =
        result.status === 'issued'
          ? { status: result.status, result: result.result }
          : result;
      return respData(safe, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const data =
      input.action === 'unboundPayslipAccess'
        ? await setUnboundPersonPayslipAccess(ctx, input.data, sessionId)
        : input.action === 'payslipAccess'
          ? await setEmployeePayslipAccess(ctx, input.data, sessionId)
          : input.action === 'configure'
            ? await configureEmployeeLogin(ctx, input.data, sessionId)
            : input.action === 'reset'
              ? await resetEmployeeLogin(ctx, input.data, sessionId)
              : await issueEmployeeLogin(ctx, input.data, sessionId);
    return respData(data, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(
      e instanceof AtomicGuardError && e.message === employeeAccessSessionError
        ? new HttpError('Please sign in.', 401)
        : e,
      request
    );
  }
}
export const Route = createFileRoute('/api/hr/employee-access')({
  server: { handlers: { GET, POST } },
});
