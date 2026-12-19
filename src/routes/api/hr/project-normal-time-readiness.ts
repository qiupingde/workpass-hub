import { createFileRoute } from '@tanstack/react-router';
import { authenticatedUser, errorResponse, HttpError } from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { AtomicGuardError } from '@/core/db/atomic';
import { getContext } from '@/modules/hr/core';
import { readCanonicalTimeReadiness } from '@/modules/hr/project-cost/canonical-time-readiness';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const p = z
      .object({
        companyId: z.string().min(1).max(100),
        payrollId: z.string().min(1).max(100),
        representation: z
          .enum([
            'normal_wage_v1',
            'normal_wage_windows_v2',
            'overtime_wage_v1',
            'overtime_wage_windows_v1',
          ])
          .optional(),
        detail: z.literal('hierarchy_v1').optional(),
      })
      .strict()
      .refine((value) => !value.detail || !!value.representation)
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    const overtime = p.representation?.startsWith('overtime_') ?? false;
    const result = await readCanonicalTimeReadiness(
      await getContext(user.id, p.companyId),
      { payrollId: p.payrollId },
      sessionId,
      p.representation ? 'first' : undefined,
      p.representation === 'normal_wage_windows_v2' ||
        p.representation === 'overtime_wage_windows_v1',
      overtime ? 'overtime' : 'normal',
      p.detail === 'hierarchy_v1'
    );
    const data = overtime
      ? {
          ...result,
          lines: result.lines.map(
            ({ lineKey, wage, windowRounding, sourceDates, hierarchy }) => ({
              lineKey,
              wage,
              sourceDates,
              ...(windowRounding ? { windowRounding } : {}),
              ...(p.detail ? { hierarchy } : {}),
            })
          ),
        }
      : result;
    return respData(data, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      error.message === 'Please sign in.'
    )
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(error, request);
  }
}

export const Route = createFileRoute('/api/hr/project-normal-time-readiness')({
  server: { handlers: { GET } },
});
