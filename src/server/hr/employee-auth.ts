import { z } from 'zod';

import { getAuth } from '@/core/auth';
import {
  assertTenantUser,
  assertTenantWriteOrigin,
} from '@/core/tenant-domains/request';
import {
  assertTenantCompany,
  getTenantRequestBinding,
} from '@/core/tenant-domains/scope';
import { getDbConfigs } from '@/modules/config/service';
import {
  allowEmployeeAuth,
  changeEmployeePassword,
  searchLoginCompanies,
} from '@/modules/hr/core/employee-login';
import { getClientIpFromCtx } from '@/lib/cookie';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData } from '@/lib/resp';

import { errorResponse, HttpError, limitedBody } from './http';

const noStore = { 'Cache-Control': 'private, no-store' };
function writeOrigin(request: Request) {
  assertTenantWriteOrigin(request.headers, new URL(request.url).origin);
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new HttpError('JSON is required.');
}
async function body(request: Request) {
  return JSON.parse(
    new TextDecoder().decode(await limitedBody(request, 8 * 1024))
  );
}
function genericLoginFailure() {
  return new HttpError(
    'Company, employee number or password is incorrect.',
    401
  );
}

export async function loginCompanies(request: Request) {
  try {
    if (
      enforceMinIntervalRateLimit(request, {
        intervalMs: 250,
        keyPrefix: 'hr-company-directory',
      }) ||
      !(await allowEmployeeAuth(
        'directory-ip',
        getClientIpFromCtx({ request }) || 'unknown',
        120,
        60000
      ))
    )
      throw new HttpError('Too many requests. Please try again shortly.', 429);
    const search =
      new URL(request.url).searchParams.get('search')?.trim() ?? '';
    if (search.length < 2) return respData({ items: [] }, { headers: noStore });
    const binding = getTenantRequestBinding();
    const items = await searchLoginCompanies(search);
    return respData(
      {
        items: binding?.companyId
          ? items.filter(
              (item: { id: string }) => item.id === binding.companyId
            )
          : items,
      },
      { headers: noStore }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}

export async function employeeSignIn(request: Request) {
  try {
    writeOrigin(request);
    const p = z
      .object({
        companyId: z.string().min(1).max(100),
        employeeNumber: z.string().min(1).max(80),
        password: z.string().min(1).max(128),
      })
      .strict()
      .parse(await body(request));
    assertTenantCompany(p.companyId);
    const auth = getAuth(await getDbConfigs());
    const response = await auth.api.employeeNumberSignIn({
      body: p,
      headers: request.headers,
      asResponse: true,
    });
    if (response.status === 429)
      throw new HttpError(
        'Too many sign-in attempts. Please try again later.',
        429
      );
    if (!response.ok) throw genericLoginFailure();
    const signed = await response.json();
    const headers = new Headers(noStore);
    for (const cookie of response.headers.getSetCookie())
      headers.append('Set-Cookie', cookie);
    return respData(
      {
        companyId: signed.companyId,
        requiresPasswordChange: signed.requiresPasswordChange,
      },
      { headers }
    );
  } catch (e) {
    // Better Auth throws APIError when a password is wrong; do not disclose its account details.
    const name = (e as any)?.name;
    return errorResponse(
      name === 'APIError' ? genericLoginFailure() : e,
      request
    );
  }
}

export async function employeeChangePassword(request: Request) {
  try {
    writeOrigin(request);
    if (
      enforceMinIntervalRateLimit(request, {
        intervalMs: 500,
        keyPrefix: 'hr-employee-password-ip',
      })
    )
      throw new HttpError('Too many attempts. Please try again later.', 429);
    const auth = await getAuth(),
      current = await auth.api.getSession({
        headers: request.headers,
        method: 'GET',
      });
    if (!current?.user) throw new HttpError('Please sign in.', 401);
    await assertTenantUser(current.user.id);
    if (
      enforceMinIntervalRateLimit(request, {
        intervalMs: 500,
        keyPrefix: 'hr-employee-password-user',
        extraKey: current.user.id,
      })
    )
      throw new HttpError('Too many attempts. Please try again later.', 429);
    if (
      !(await allowEmployeeAuth(
        'change-password',
        current.user.id,
        10,
        15 * 60000
      ))
    )
      throw new HttpError('Too many attempts. Please try again later.', 429);
    const result = await changeEmployeePassword(
      current.user.id,
      current.session.id,
      await body(request)
    );
    return respData(result, { headers: noStore });
  } catch (e) {
    return errorResponse(e, request);
  }
}
