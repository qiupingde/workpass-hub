import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { ApiError, apiGet } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { hrCalendarDate, hrCalendarMonth } from '@/lib/hr-date-display';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { t } from './helpers';

const tr = (key: string) => t('projectSalary.' + key);
const amount = z.number().int().nonnegative().max(100_000_000);
const item = z
  .object({
    person: z
      .object({ id: z.string(), name: z.string(), code: z.string().nullable() })
      .strict(),
    source: z
      .object({
        payrollId: z.string(),
        calculationId: z.string(),
        lineId: z.string(),
        personId: z.string(),
        period: z.string(),
        currency: z.string().regex(/^[A-Z]{3}$/),
        amountCents: amount,
        window: z
          .object({
            id: z.string(),
            version: z.number(),
            startOn: z.string(),
            endOn: z.string(),
            postingMonth: z.string(),
            scheduledPayOn: z.string(),
            timezone: z.string(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    revision: z.number().int().positive(),
    savedAt: z.number(),
    unallocatedCents: amount,
    allocations: z.array(
      z
        .object({
          projectId: z.string(),
          amountCents: amount,
          project: z
            .object({
              id: z.string(),
              version: z.number(),
              code: z.string(),
              name: z.string(),
              nameTranslations: z.record(z.string(), z.string()),
            })
            .strict(),
        })
        .strict()
    ),
  })
  .strict();
const response = z
  .object({
    period: z.string(),
    historical: z.literal(true),
    items: z.array(item).max(100),
  })
  .strict();

/** The original allocation is evidence only and is not a current project cost. */
export function ProjectSalaryHistory({
  companyId,
  userId,
  sessionId,
  period,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  period: string;
}) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ['project-salary-history', userId, sessionId, companyId, period],
    enabled: open && !!sessionId,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        companyId,
        period,
        view: 'corrected-history',
      });
      const value = response.parse(
        await apiGet<unknown>('/api/hr/project-salary-allocation?' + params, {
          signal,
        })
      );
      if (
        value.period !== period ||
        value.items.some(
          (row) =>
            row.source.period !== period ||
            row.person.id !== row.source.personId ||
            row.allocations.some(
              (part) =>
                part.projectId !== part.project.id || part.amountCents <= 0
            ) ||
            new Set(row.allocations.map((part) => part.projectId)).size !==
              row.allocations.length ||
            row.unallocatedCents +
              row.allocations.reduce(
                (sum, part) => sum + part.amountCents,
                0
              ) !==
              row.source.amountCents
        )
      )
        throw Error('Invalid history');
      return value;
    },
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403].includes(query.error.httpStatus ?? 0)
    ) {
      window.dispatchEvent(
        new CustomEvent('hr:project-salary-access-denied', {
          detail: JSON.stringify([companyId, userId]),
        })
      );
    }
  }, [query.error, companyId, userId]);
  const money = (cents: number, currency: string) =>
    `${currency} ${(cents / 100).toFixed(2)}`;
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          if (open) setOpen(false);
          else {
            setOpen(true);
            if (query.data) void query.refetch();
          }
        }}
      >
        {tr('historyTitle')}
      </Button>
      {open && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">{tr('historyScope')}</p>
          {query.isFetching && <p role="status">{tr('pickerLoading')}</p>}
          {query.isError && <p role="alert">{tr('unavailable')}</p>}
          {!query.isFetching && !query.isError && query.data && (
            <>
              {!query.data.items.length && <p>{tr('historyEmpty')}</p>}
              {query.data.items.map((row) => (
                <article
                  key={row.source.lineId}
                  className="space-y-2 rounded-lg border p-3"
                >
                  <strong>
                    {row.person.name}
                    {row.person.code ? ` · ${row.person.code}` : ''}
                  </strong>
                  <p className="text-muted-foreground text-sm">
                    {row.source.window
                      ? `${hrCalendarDate(row.source.window.startOn)} – ${hrCalendarDate(row.source.window.endOn)}`
                      : hrCalendarMonth(row.source.period)}{' '}
                    · {tr('historyRevision')} {row.revision}
                  </p>
                  <p>
                    {tr('summaryFixed')}:{' '}
                    {money(row.source.amountCents, row.source.currency)}
                  </p>
                  {row.allocations.map((part) => (
                    <div
                      key={part.projectId}
                      className="flex justify-between gap-3"
                    >
                      <span>
                        {configuredText(
                          part.project.name,
                          part.project.nameTranslations,
                          getLocale()
                        )}{' '}
                        · {part.project.code}
                      </span>
                      <span>
                        {money(part.amountCents, row.source.currency)}
                      </span>
                    </div>
                  ))}
                  <p>
                    {tr('summaryUnallocated')}:{' '}
                    {money(row.unallocatedCents, row.source.currency)}
                  </p>
                </article>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
