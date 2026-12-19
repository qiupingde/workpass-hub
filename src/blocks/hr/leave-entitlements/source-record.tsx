import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { AttendanceCalculation } from '@/config/hr/attendance';
import type {
  EntitlementConfiguration,
  EntitlementSourceReference,
} from '@/config/hr/leave-entitlements';
import { apiGet } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { fixedLeavePreviewCompatible } from '../leave-workspace/preview-mode';
import type { LeaveRow } from '../leave-workspace/request-card';
import { RosterPreviewDetails } from '../leave-workspace/roster-display';
import { rosterDisplay } from '../leave-workspace/roster-display-model';
import { et, Notice, QueryBody, sourceLabel, Summary } from './common';
import {
  useEntitlementQuery,
  type EntitlementContext,
} from './use-entitlements';

export function useExactLeave(
  ctx: EntitlementContext,
  id: string,
  scope: 'mine' | 'review',
  enabled = true
) {
  return useQuery({
    queryKey: [
      'leave-entitlements',
      ctx.userId,
      ctx.companyId,
      ctx.sessionId,
      ctx.format,
      'leave-source',
      scope,
      id,
    ],
    queryFn: async ({ signal }) => {
      const value = await apiGet<{ items: LeaveRow[] }>(
        '/api/hr/mobile/leave?' +
          new URLSearchParams({ companyId: ctx.companyId, id, scope }),
        {
          signal,
          ...(ctx.format
            ? { headers: { 'X-WorkPass-Leave-Format': ctx.format } }
            : {}),
        }
      );
      const capability = {
        selectedFormat: ctx.format,
        roster: { read: ctx.format === 'roster-v2' },
      };
      if (
        !Array.isArray(value.items) ||
        value.items.some(
          (row) =>
            row.id !== id ||
            (!fixedLeavePreviewCompatible(row) &&
              !rosterDisplay(
                row,
                capability,
                row.calculationMode,
                row.policyId || ''
              ))
        )
      )
        throw Error(et('invalidResponse'));
      return value;
    },
    retry: false,
    gcTime: 0,
    enabled: enabled && !!id,
  });
}
export function ExactLeave({
  ctx,
  id,
  scope,
}: {
  ctx: EntitlementContext;
  id: string;
  scope: 'mine' | 'review';
}) {
  const q = useExactLeave(ctx, id, scope);
  return (
    <QueryBody query={q}>
      {(d) => {
        const row = d.items.find((r) => r.id === id);
        const roster =
          row &&
          rosterDisplay(
            row,
            {
              selectedFormat: ctx.format,
              roster: { read: ctx.format === 'roster-v2' },
            },
            row.calculationMode,
            row.policyId || ''
          );
        return row ? (
          <>
            <Summary
              rows={[
                [et('person'), row.personName],
                [et('leaveDates'), row.startOn + ' → ' + row.endOn],
                [et('status'), et('status.' + row.status)],
                [et('recordId'), row.id],
              ]}
            />
            {roster && <RosterPreviewDetails value={roster} />}
          </>
        ) : (
          <Notice>{et('sourceUnavailable')}</Notice>
        );
      }}
    </QueryBody>
  );
}
function ExactCalculation({
  ctx,
  id,
}: {
  ctx: EntitlementContext;
  id: string;
}) {
  const q = useQuery({
    queryKey: [
      'leave-entitlements',
      ctx.userId,
      ctx.companyId,
      'calculation-source',
      id,
    ],
    queryFn: ({ signal }) =>
      apiGet<AttendanceCalculation>(
        '/api/hr/attendance?' +
          new URLSearchParams({
            companyId: ctx.companyId,
            view: 'calculation',
            id,
          }),
        { signal }
      ),
    retry: false,
    gcTime: 0,
  });
  return (
    <QueryBody query={q}>
      {(d) => (
        <Summary
          rows={[
            [et('person'), d.personName],
            [et('businessDate'), d.businessDate],
            [et('recordId'), d.id],
            [
              et('sourceState'),
              et(
                d.sourceCurrent === true
                  ? 'sourceCurrent'
                  : d.sourceCurrent === false
                    ? 'sourceChanged'
                    : 'unknown'
              ),
            ],
            [et('observedMinutes'), d.elapsedMinutes],
          ]}
        />
      )}
    </QueryBody>
  );
}
export function SourceRecord({
  ctx,
  source: s,
}: {
  ctx: EntitlementContext;
  source: EntitlementSourceReference;
}) {
  const [opened, setOpened] = useState(false);
  const config = useEntitlementQuery<EntitlementConfiguration>(
    ctx,
    'configuration'
  );
  return (
    <section className="space-y-3 rounded border p-4">
      <h3 className="font-semibold">{et('source')}</h3>
      <Summary
        rows={[
          [et('source'), sourceLabel(s)],
          [et('businessDate'), s.businessDate],
          [et('holidayOn'), s.holidayOn],
          [
            et('verifiedPh'),
            s.verifiedRawPhMinutes === null
              ? et('unknown')
              : String(s.verifiedRawPhMinutes) + ' ' + et('unit.minute'),
          ],
          [
            et('sourceState'),
            et(
              s.sourceCurrent === null
                ? 'unknown'
                : s.sourceCurrent
                  ? 'sourceCurrent'
                  : 'sourceChanged'
            ),
          ],
        ]}
      />
      {s.canOpenRecord && (s.calculationId || s.requestId) && (
        <Button variant="outline" onClick={() => setOpened(!opened)}>
          {et(opened ? 'closeSource' : 'openSource')}
        </Button>
      )}
      {opened &&
        s.canOpenRecord &&
        (s.calculationId ? (
          <ExactCalculation ctx={ctx} id={s.calculationId} />
        ) : s.requestId &&
          config.data &&
          !config.isFetching &&
          !config.error ? (
          <ExactLeave
            ctx={ctx}
            id={s.requestId}
            scope={config.data.canManage ? 'review' : 'mine'}
          />
        ) : null)}
      {!s.canOpenRecord && (
        <p className="text-muted-foreground text-sm">{et('minimalSource')}</p>
      )}
    </section>
  );
}
