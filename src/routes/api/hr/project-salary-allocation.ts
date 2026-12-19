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
import { readProjectCombinedWageSummary } from '@/modules/hr/project-cost/combined-wage-summary';
import {
  listCorrectedSalaryAllocationHistory,
  listProjectSalaryLines,
  listProjectSalaryPayrolls,
  listProjectSalaryProjects,
  readProjectSalaryAllocation,
  saveProjectSalaryAllocation,
} from '@/modules/hr/project-cost/salary-allocation';
import { readProjectFixedSalarySummary } from '@/modules/hr/project-cost/salary-summary';
import { readProjectTimeWageSummary } from '@/modules/hr/project-cost/time-wage-summary';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const raw = Object.fromEntries(new URL(request.url).searchParams);
    if (raw.view === 'combined-wage-summary-page') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('combined-wage-summary-page'),
          period: z.string(),
          after: z.string().min(1).max(100).optional(),
          limit: z.coerce.number().int().min(1).max(10),
          coverage: z.literal('gross_v1').optional(),
          labels: z.literal('snapshot_v1').optional(),
        })
        .strict()
        .parse(raw);
      return respData(
        await readProjectCombinedWageSummary(
          await getContext(user.id, p.companyId),
          {
            period: p.period,
            page: { after: p.after ?? null, limit: p.limit },
            ...(p.coverage ? { coverage: p.coverage } : {}),
            ...(p.labels ? { labels: p.labels } : {}),
          },
          sessionId
        ),
        { headers }
      );
    }
    if (raw.view === 'combined-wage-summary') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('combined-wage-summary'),
          period: z.string(),
          coverage: z.literal('gross_v1').optional(),
          labels: z.literal('snapshot_v1').optional(),
        })
        .strict()
        .parse(raw);
      return respData(
        await readProjectCombinedWageSummary(
          await getContext(user.id, p.companyId),
          {
            period: p.period,
            ...(p.coverage ? { coverage: p.coverage } : {}),
            ...(p.labels ? { labels: p.labels } : {}),
          },
          sessionId
        ),
        { headers }
      );
    }
    if (raw.view === 'time-wage-summary') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('time-wage-summary'),
          period: z.string(),
          labels: z.literal('snapshot_v1').optional(),
        })
        .strict()
        .parse(raw);
      return respData(
        await readProjectTimeWageSummary(
          await getContext(user.id, p.companyId),
          { period: p.period, ...(p.labels ? { labels: p.labels } : {}) },
          sessionId
        ),
        { headers }
      );
    }
    if (raw.view === 'corrected-history') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('corrected-history'),
          period: z.string(),
        })
        .strict()
        .parse(raw);
      return respData(
        await listCorrectedSalaryAllocationHistory(
          await getContext(user.id, p.companyId),
          { period: p.period },
          sessionId
        ),
        { headers }
      );
    }
    if (raw.view === 'fixed-summary') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('fixed-summary'),
          period: z.string(),
          representation: z.literal('regular_windows_v1').optional(),
        })
        .strict()
        .parse(raw);
      return respData(
        await readProjectFixedSalarySummary(
          await getContext(user.id, p.companyId),
          {
            period: p.period,
            includeWindows: p.representation === 'regular_windows_v1',
          },
          sessionId
        ),
        { headers }
      );
    }
    if (raw.view === 'payrolls') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('payrolls'),
          period: z.string(),
          search: z.string().max(100).default(''),
          after: z.string().min(1).max(100).optional(),
          limit: z.coerce.number().int().min(1).max(50).default(25),
          representation: z.literal('regular_windows_v1').optional(),
        })
        .strict()
        .parse(raw);
      return respData(
        await listProjectSalaryPayrolls(
          await getContext(user.id, p.companyId),
          {
            period: p.period,
            search: p.search,
            after: p.after,
            limit: p.limit,
            includeWindows: p.representation === 'regular_windows_v1',
          },
          sessionId
        ),
        { headers }
      );
    }
    if (raw.view === 'projects') {
      const p = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('projects'),
          after: z.string().min(1).max(100).optional(),
          limit: z.coerce.number().int().min(1).max(100).default(100),
        })
        .strict()
        .parse(raw);
      return respData(
        await listProjectSalaryProjects(
          await getContext(user.id, p.companyId),
          { after: p.after, limit: p.limit },
          sessionId
        ),
        { headers }
      );
    }
    const p = z
      .object({
        companyId: z.string().min(1).max(100),
        payrollId: z.string().min(1).max(100),
        lineId: z.string().min(1).max(100).optional(),
      })
      .strict()
      .parse(raw);
    const ctx = await getContext(user.id, p.companyId);
    return respData(
      p.lineId
        ? await readProjectSalaryAllocation(
            ctx,
            { payrollId: p.payrollId, lineId: p.lineId },
            sessionId
          )
        : await listProjectSalaryLines(
            ctx,
            { payrollId: p.payrollId },
            sessionId
          ),
      { headers }
    );
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      error.message === 'Please sign in.'
    )
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(error, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const p = z
      .object({
        companyId: z.string().min(1).max(100),
        data: z.unknown(),
        expectedSessionId: z.string().min(1).max(200).optional(),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 16 * 1024))
        )
      );
    if (
      p.data &&
      typeof p.data === 'object' &&
      'recoveryVersion' in p.data &&
      p.expectedSessionId !== sessionId
    )
      throw new HttpError('Please sign in.', 401);
    return respData(
      await saveProjectSalaryAllocation(
        await getContext(user.id, p.companyId),
        p.data,
        sessionId
      ),
      { headers }
    );
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      error.message === 'Please sign in.'
    )
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/project-salary-allocation')({
  server: { handlers: { GET, POST } },
});
