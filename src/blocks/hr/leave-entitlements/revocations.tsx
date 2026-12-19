import { useState } from 'react';

import type {
  EntitlementConfiguration,
  EntitlementPage,
  LeaveRevocation,
} from '@/config/hr/leave-entitlements';
import { Button } from '@/components/ui/button';

import {
  revocationShowsQuotaRefund,
  unlimitedRevocationCopyKey,
} from '../leave-workspace/accounting-copy';
import { RosterPreviewDetails } from '../leave-workspace/roster-display';
import { rosterDisplay } from '../leave-workspace/roster-display-model';
import { stamp } from '../workspace/helpers';
import type { EntitlementOpen } from './accounts';
import {
  Blockers,
  Empty,
  et,
  Notice,
  Pager,
  Qty,
  QueryBody,
  Reason,
  Select,
  Summary,
} from './common';
import {
  useEntitlementQuery,
  useEntitlementWrite,
  type EntitlementContext,
} from './use-entitlements';

function revocationRosterDisplay(
  row: {
    calculationMode?: string;
    segments?: Array<{
      date: string;
      businessDate: string;
      startMinute: number;
      endMinute: number;
      chargeMinutes: number;
    }>;
  },
  ctx: EntitlementContext
) {
  if (row.calculationMode !== 'roster' || !row.segments) return null;
  return rosterDisplay(
    {
      ...row,
      policyId: 'revocation',
      durationMinutes: row.segments.reduce(
        (sum, part) => sum + part.chargeMinutes,
        0
      ),
    },
    {
      selectedFormat: ctx.format,
      roster: { read: ctx.format === 'roster-v2' },
    },
    'roster',
    'revocation'
  );
}

export function Revocations({
  ctx,
  config,
  open,
}: {
  ctx: EntitlementContext;
  config: EntitlementConfiguration;
  open: EntitlementOpen;
}) {
  const [scope, setScope] = useState(config.personId ? 'mine' : 'review'),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1);
  const q = useEntitlementQuery<EntitlementPage<LeaveRevocation>>(
    ctx,
    'revocations',
    { scope, status, page: String(page), pageSize: '20' }
  );
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">{et('revocations')}</h2>
      <Notice>{et('revocationGeneralHelp')}</Notice>
      <div className="flex flex-wrap gap-3">
        {config.personId && (
          <Button
            variant={scope === 'mine' ? 'default' : 'outline'}
            onClick={() => {
              setScope('mine');
              setPage(1);
            }}
          >
            {et('mine')}
          </Button>
        )}
        {config.canReviewRevocations && (
          <Button
            variant={scope === 'review' ? 'default' : 'outline'}
            onClick={() => {
              setScope('review');
              setPage(1);
            }}
          >
            {et('review')}
          </Button>
        )}
        <Select
          label="status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          {['', 'pending', 'approved', 'rejected', 'cancelled'].map((v) => (
            <option key={v} value={v}>
              {et('status.' + (v || 'all'))}
            </option>
          ))}
        </Select>
      </div>
      <QueryBody query={q}>
        {(d) => (
          <>
            {!d.items.length && <Empty>{et('empty')}</Empty>}
            {d.items.map((r) => (
              <article key={r.id} className="space-y-3 rounded border p-4">
                <p>
                  {r.personName} · {r.leaveStartOn} → {r.leaveEndOn} ·{' '}
                  {et('status.' + r.status)}
                </p>
                <Button
                  variant="outline"
                  onClick={() => open('revocation', r.id)}
                >
                  {et('openRevocation')}
                </Button>
              </article>
            ))}
            <Pager {...d} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function RequestRevocation({
  ctx,
  id,
}: {
  ctx: EntitlementContext;
  id: string;
  config: EntitlementConfiguration;
}) {
  const [reason, setReason] = useState(''),
    q = useEntitlementQuery<{
      id: string;
      personName: string;
      startOn: string;
      endOn: string;
      status: string;
      version: number;
      canRequestRevocation: boolean;
      quotaMode?: 'unlimited';
      calculationMode?: 'roster';
      segments?: Array<{
        date: string;
        businessDate: string;
        startMinute: number;
        endMinute: number;
        chargeMinutes: number;
      }>;
    }>(ctx, 'revocableLeave', { id }),
    write = useEntitlementWrite();
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">{et('requestRevocation')}</h2>
      <QueryBody query={q}>
        {(r) => (
          <>
            <Notice>
              {et(
                r.quotaMode === 'unlimited'
                  ? 'unlimitedRevocationIntro'
                  : 'revocationHelp'
              )}
            </Notice>
            <Summary
              rows={[
                [et('person'), r.personName],
                [et('leaveDates'), r.startOn + ' → ' + r.endOn],
                [et('status'), et('status.' + r.status)],
                [et('recordId'), r.id],
              ]}
            />
            {revocationRosterDisplay(r, ctx) && (
              <RosterPreviewDetails value={revocationRosterDisplay(r, ctx)!} />
            )}
            {r.canRequestRevocation ? (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void write
                    .run('revocation.request', {
                      requestId: r.id,
                      version: r.version,
                      reason,
                    })
                    .catch(() => {});
                }}
              >
                <Reason value={reason} onChange={setReason} />
                <Button
                  type="submit"
                  disabled={!reason.trim() || write.busy || write.unresolved}
                >
                  {et('requestRevocation')}
                </Button>
              </form>
            ) : (
              <Notice>{et('cannotRevoke')}</Notice>
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function RevocationBody({
  row: r,
  ctx,
}: {
  row: LeaveRevocation;
  ctx: EntitlementContext;
}) {
  const [reason, setReason] = useState(''),
    write = useEntitlementWrite();
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">
        {et('revocation')} · {r.personName}
      </h2>
      <Summary
        rows={[
          [et('status'), et('status.' + r.status)],
          [et('leaveDates'), r.leaveStartOn + ' → ' + r.leaveEndOn],
          [
            et('coverage'),
            r.coverageMinutes === null ? (
              et('unknown')
            ) : (
              <Qty ticks={r.coverageMinutes} unit="minute" />
            ),
          ],
          ...(!revocationShowsQuotaRefund(r.quotaMode)
            ? []
            : ([
                [
                  et('refund'),
                  r.refund ? (
                    <Qty
                      ticks={r.refund.ticks}
                      unit={r.refund.unit}
                      scale={r.refund.ticksPerUnit}
                    />
                  ) : (
                    et('notApplicable')
                  ),
                ],
                [
                  et('refundDestination'),
                  et('refundDestination.' + r.refundDestination),
                ],
                [
                  et('expiredRefund'),
                  r.refund ? (
                    <Qty ticks={r.expiredRefundTicks} unit={r.refund.unit} />
                  ) : (
                    et('notApplicable')
                  ),
                ],
              ] as Array<[string, React.ReactNode]>)),
          [et('requestedAt'), stamp(r.requestedAt)],
          [et('reviewedAt'), r.reviewedAt ? stamp(r.reviewedAt) : et('notYet')],
        ]}
      />
      {revocationRosterDisplay(r, ctx) && (
        <RosterPreviewDetails value={revocationRosterDisplay(r, ctx)!} />
      )}
      <p className="whitespace-pre-wrap">
        {et('reason')}: {r.reason}
      </p>
      {r.reviewReason && (
        <p className="whitespace-pre-wrap">
          {et('reviewReason')}: {r.reviewReason}
        </p>
      )}
      <Notice>
        {et(
          revocationShowsQuotaRefund(r.quotaMode)
            ? 'refundHelp'
            : unlimitedRevocationCopyKey(r.status)
        )}
      </Notice>
      <Blockers items={r.blockers} />
      {(r.canReview || r.canCancel) && (
        <div className="space-y-3">
          <Reason value={reason} onChange={setReason} />
          <div className="flex flex-wrap gap-2">
            {r.canReview &&
              (r.calculationMode !== 'roster' ||
                ctx.rosterRevocationReview === true) &&
              (['approved', 'rejected'] as const).map((decision) => (
                <Button
                  key={decision}
                  variant={decision === 'approved' ? 'default' : 'outline'}
                  disabled={
                    !reason.trim() ||
                    write.busy ||
                    write.unresolved ||
                    (decision === 'approved' && r.blockers.length > 0)
                  }
                  onClick={() =>
                    void write
                      .run('revocation.review', {
                        id: r.id,
                        version: r.version,
                        decision,
                        reason,
                      })
                      .catch(() => {})
                  }
                >
                  {et(
                    decision === 'approved'
                      ? 'approveRevocation'
                      : 'rejectRevocation'
                  )}
                </Button>
              ))}
            {r.canCancel && (
              <Button
                variant="outline"
                disabled={!reason.trim() || write.busy || write.unresolved}
                onClick={() =>
                  void write
                    .run('revocation.cancel', {
                      id: r.id,
                      version: r.version,
                      reason,
                    })
                    .catch(() => {})
                }
              >
                {et('cancelRevocation')}
              </Button>
            )}
          </div>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        {et('leaveId')}: {r.requestId} · {et('recordId')}: {r.id}
      </p>
    </section>
  );
}
export function RevocationDetail({
  ctx,
  id,
}: {
  ctx: EntitlementContext;
  id: string;
}) {
  const q = useEntitlementQuery<LeaveRevocation>(ctx, 'revocation', { id });
  return (
    <QueryBody query={q}>
      {(r) => <RevocationBody key={r.id + ':' + r.version} row={r} ctx={ctx} />}
    </QueryBody>
  );
}
