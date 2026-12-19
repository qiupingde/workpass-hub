import { DrizzleQueryError } from 'drizzle-orm/errors';

import { getAuth } from '@/core/auth';
import { AtomicGuardError } from '@/core/db/atomic';
import {
  assertTenantUser,
  assertTenantWriteOrigin,
} from '@/core/tenant-domains/request';
import { requiresEmployeePasswordChange } from '@/modules/hr/core/employee-login';
import { requiresStaffPasswordChange } from '@/modules/hr/core/staff-accounts';
import { respErr } from '@/lib/resp';

import { hrRequestLocale, localizeHrError } from './error-localization';
import { allowHrWrite } from './rate-limit';
import { localizeTenantDomainError } from './tenant-domain-errors';

export class HttpError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}
export async function authenticatedUser(request: Request, write = false) {
  if (write) {
    assertTenantWriteOrigin(request.headers, new URL(request.url).origin);
  }
  const auth = await getAuth();
  const session = await auth.api.getSession({
    headers: request.headers,
    method: 'GET',
  });
  if (!session?.user) throw new HttpError('Please sign in.', 401);
  await assertTenantUser(session.user.id);
  if (await requiresEmployeePasswordChange(session.user.id)) {
    const e = new HttpError(
      'Change your initial employee password before continuing.',
      403
    );
    Object.assign(e, { reasonCode: 'employee_password_change_required' });
    throw e;
  }
  if (await requiresStaffPasswordChange(session.user.id)) {
    const e = new HttpError(
      'Change your initial password before continuing.',
      403
    );
    Object.assign(e, { reasonCode: 'staff_password_change_required' });
    throw e;
  }
  if (write) {
    if (!allowHrWrite(session.user.id))
      throw new HttpError('Too many updates. Please retry in one minute.', 429);
  }
  return session.user;
}
export async function limitedBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length') || 0) > limit)
    throw new HttpError('File or request is too large.', 413);
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError('Request body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError('File or request is too large.', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return bytes;
}
export async function readForm(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data'))
    throw new HttpError('A multipart file upload is required.');
  const bytes = await limitedBody(request, 9 * 1024 * 1024);
  return new Response(bytes, {
    headers: { 'content-type': request.headers.get('content-type')! },
  }).formData();
}
export function errorResponse(error: unknown, request?: Request) {
  const e = error as {
    name?: string;
    message?: string;
    status?: number;
    issues?: unknown;
    reasonCode?: string;
  };
  const status =
    error instanceof AtomicGuardError
      ? 409
      : error instanceof DrizzleQueryError
        ? 500
        : (error instanceof HttpError || e?.name === 'HrError') &&
            Number.isInteger(e.status) &&
            e.status! >= 400 &&
            e.status! <= 599
          ? e.status!
          : 400;
  const reasonCode =
    error instanceof AtomicGuardError &&
    (e?.message ===
      'Employee records changed. Reload the payroll import preview.' ||
      e?.message ===
        'Payroll history changed. Reload the payroll import preview.')
      ? 'payroll_import_source_changed'
      : e?.reasonCode === 'payroll_import_capacity' && e?.name === 'HrError'
        ? 'payroll_import_capacity'
        : e?.reasonCode === 'employee_password_change_required' ||
            e?.reasonCode === 'staff_password_change_required'
          ? e.reasonCode
          : e?.reasonCode === 'payroll_upgrade_required'
            ? 'payroll_upgrade_required'
            : e?.reasonCode === 'work_limit_exceeded' ||
                e?.message ===
                  'Company work limits would be exceeded. Review the limits or request an exception.'
              ? 'work_limit_exceeded'
              : e?.reasonCode === 'work_limit_source_changed' ||
                  e?.message ===
                    'Work-limit policy, input or source changed. Create a new evaluation.'
                ? 'work_limit_source_changed'
                : undefined;
  if (reasonCode)
    return Response.json(
      {
        code: -1,
        message: localizeHrError(error, hrRequestLocale(request)),
        reasonCode,
      },
      {
        status:
          reasonCode === 'employee_password_change_required' ||
          reasonCode === 'staff_password_change_required'
            ? 403
            : 409,
        headers: {
          'Cache-Control': 'private, no-store',
          'Content-Language': hrRequestLocale(request),
        },
      }
    );
  return respErr(
    localizeTenantDomainError(error, hrRequestLocale(request)) ??
      localizeHrError(error, hrRequestLocale(request)),
    {
      status,
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Language': hrRequestLocale(request),
      },
    }
  );
}
