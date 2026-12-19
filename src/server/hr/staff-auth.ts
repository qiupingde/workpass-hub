import { getAuth } from '@/core/auth';
import {
  assertTenantUser,
  assertTenantWriteOrigin,
} from '@/core/tenant-domains/request';
import { allowEmployeeAuth } from '@/modules/hr/core/employee-login';
import { changeStaffPassword } from '@/modules/hr/core/staff-accounts';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData } from '@/lib/resp';

import { errorResponse, HttpError, limitedBody } from './http';

/** Replace an administrator-issued initial password (staff accounts). */
export async function staffChangePassword(request: Request) {
  try {
    assertTenantWriteOrigin(request.headers, new URL(request.url).origin);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    if (
      enforceMinIntervalRateLimit(request, {
        intervalMs: 500,
        keyPrefix: 'hr-staff-password-ip',
      })
    )
      throw new HttpError('Too many attempts. Please try again later.', 429);
    const current = await (
      await getAuth()
    ).api.getSession({ headers: request.headers, method: 'GET' });
    if (!current?.user) throw new HttpError('Please sign in.', 401);
    await assertTenantUser(current.user.id);
    if (
      !(await allowEmployeeAuth(
        'staff-change-password',
        current.user.id,
        10,
        15 * 60000
      ))
    )
      throw new HttpError('Too many attempts. Please try again later.', 429);
    const input = JSON.parse(
      new TextDecoder().decode(await limitedBody(request, 8 * 1024))
    );
    const result = await changeStaffPassword(
      current.user.id,
      current.session.id,
      input
    );
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
