import { getContext } from '@/modules/hr/core';
import {
  mobileBootstrap,
  mobilePayrolls,
  mobilePeople,
  mobileSites,
  mobileTimesheets,
} from '@/modules/hr/mobile';
import { respData } from '@/lib/resp';

import { authenticatedUser, errorResponse, HttpError } from './http';

export function mobileRead(
  section: 'bootstrap' | 'people' | 'sites' | 'timesheets' | 'payrolls'
) {
  return async ({ request }: { request: Request }) => {
    try {
      const account = await authenticatedUser(request);
      const params = Object.fromEntries(new URL(request.url).searchParams);
      if (section === 'bootstrap')
        return respData(
          await mobileBootstrap(
            { id: account.id, name: account.name, email: account.email },
            params.companyId
          ),
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      if (!params.companyId) throw new HttpError('Company is required');
      const ctx = await getContext(account.id, params.companyId);
      const fn = {
        people: mobilePeople,
        sites: mobileSites,
        timesheets: mobileTimesheets,
        payrolls: mobilePayrolls,
      }[section];
      return respData(await fn(ctx, params), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } catch (error) {
      return errorResponse(error, request);
    }
  };
}
