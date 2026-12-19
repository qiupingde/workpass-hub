import { useEffect, useReducer, useRef, useState } from 'react';

import { apiPost } from '@/lib/api-client';
import { payrollAdjustmentsPath } from '@/lib/hr-payroll-adjustments-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { parseMoney, validDate } from '../payroll-settlement/validation';
import { t } from '../workspace/helpers';
import {
  amount,
  at,
  Entry,
  ErrorNotice,
  Field,
  Note,
  Notice,
  Select,
  Toggle,
} from './common';
import { LeaveSourceDisclosure } from './leave-source-disclosure';
import { LeaveSourceMonth } from './leave-source-month';
import {
  emptyLeaveSourceCashState,
  leaveSourceCashReducer,
} from './leave-source-state';
import { useAdjustmentWrite, type AdjustmentContext } from './use-adjustments';

type Source = {
  id: string;
  requestId: string;
  personId: string;
  status: string;
  version: number;
  sourceFingerprint: string;
  sourceCurrent: boolean | null;
  canApprove: boolean;
  postingId: string | null;
  sourcePostingFingerprint: string | null;
  monthAssignment: {
    id: string;
    version: number;
    status: string;
    postingMonth: string;
    createdBy: string;
  } | null;
  canProposeMonth: boolean;
  canApproveMonth: boolean;
  canCancelMonth: boolean;
  monthRevocation: {
    id: string;
    version: number;
    status: string;
    createdBy: string;
  } | null;
  monthHistory: Array<{
    id: string;
    postingMonth: string;
    revoked: number;
    reason: string;
    reviewReason: string | null;
    revocationReason: string | null;
    revocationReviewReason: string | null;
  }>;
  canProposeMonthRevocation: boolean;
  canApproveMonthRevocation: boolean;
  canCancelMonthRevocation: boolean;
  sourcePublication: { id: string; version: number } | null;
  canManageSourcePublication: boolean;
  preliminaryEstimate: {
    signedDeltaCents: number;
    recoverableCents: number;
    netPaidCents: number;
  } | null;
  currentSettlement: {
    version: number;
    recoverableCents: number;
    returnedCents: number;
    canRecordReturn: boolean;
  } | null;
  sourceReturns: Array<{
    id: string;
    version: number;
    kind: string;
    status: string;
    amountCents: number;
    occurredOn: string;
    canReverse: boolean;
  }>;
};
type Preview = {
  sourceFingerprint: string;
  preliminaryEstimate: Source['preliminaryEstimate'];
};
export function LeaveSourceAdjustments({
  ctx,
  selectedId,
}: {
  ctx: AdjustmentContext;
  selectedId: string;
}) {
  const ops = useAdjustmentWrite();
  const [requestId, setRequestId] = useState(() =>
      typeof window === 'undefined'
        ? ''
        : new URLSearchParams(window.location.search).get('leaveRequestId') ||
          ''
    ),
    [draftReason, setDraftReason] = useState(''),
    [decisionReason, setDecisionReason] = useState(''),
    [cancelReason, setCancelReason] = useState(''),
    [preview, setPreview] = useState<Preview | null>(null),
    [detail, setDetail] = useState<Source | null>(null),
    [activeDetailId, setActiveDetailId] = useState(selectedId),
    [detailEpoch, setDetailEpoch] = useState(0),
    [rows, setRows] = useState<
      Array<{ id: string; requestId: string; status: string }>
    >([]),
    [filter, setFilter] = useState('draft'),
    [page, setPage] = useState(1),
    [hasMore, setHasMore] = useState(false),
    [error, setError] = useState<Error | null>(null),
    [busy, setBusy] = useState(false),
    [detailBusy, setDetailBusy] = useState(false),
    [previewBusy, setPreviewBusy] = useState(false),
    [decisionConfirmed, setDecisionConfirmed] = useState(false),
    [cancelConfirmed, setCancelConfirmed] = useState(false);
  const previewRevision = useRef(0);
  const detailRevision = useRef(0);
  const activeDetailRef = useRef(selectedId);
  useEffect(() => {
    previewRevision.current++;
    setPreview(null);
    setPreviewBusy(false);
    return () => {
      previewRevision.current++;
    };
  }, [ctx.companyId, ctx.userId]);
  const [cash, dispatchCash] = useReducer(
    leaveSourceCashReducer,
    undefined,
    emptyLeaveSourceCashState
  );
  const {
    amount: amountText,
    date: returnDate,
    reason: returnReason,
    confirmed: returnConfirmed,
    method,
    reference,
  } = cash.record;
  const {
    id: reversal,
    date: reverseDate,
    reason: reverseReason,
    confirmed: reverseConfirmed,
  } = cash.reversal;
  const setAmount = (value: string) =>
    dispatchCash({ type: 'record.update', field: 'amount', value });
  const setReturnDate = (value: string) =>
    dispatchCash({ type: 'record.update', field: 'date', value });
  const setReturnReason = (value: string) =>
    dispatchCash({ type: 'record.update', field: 'reason', value });
  const setReference = (value: string) =>
    dispatchCash({ type: 'record.update', field: 'reference', value });
  const setReturnConfirmed = (value: boolean) =>
    dispatchCash({ type: 'record.confirm', value });
  const setMethod = (value: typeof method) =>
    dispatchCash({ type: 'record.method', value });
  const setReverseDate = (value: string) =>
    dispatchCash({ type: 'reversal.update', field: 'date', value });
  const setReverseReason = (value: string) =>
    dispatchCash({ type: 'reversal.update', field: 'reason', value });
  const setReverseConfirmed = (value: boolean) =>
    dispatchCash({ type: 'reversal.confirm', value });
  const setReversal = (id: string) =>
    dispatchCash({ type: 'reversal.open', id });
  const post = <T,>(action: string, data: unknown) =>
    apiPost<T>(payrollAdjustmentsPath, {
      companyId: ctx.companyId,
      action,
      data,
    });
  const load = async () => {
    const revision = ++detailRevision.current;
    const targetId = activeDetailRef.current;
    setDetail(null);
    setDetailBusy(true);
    try {
      const list = await post<{ items: typeof rows; hasMore: boolean }>(
        'leaveSource.list',
        {
          status: filter,
          page,
          pageSize: 20,
        }
      );
      if (detailRevision.current !== revision) return;
      setRows(list.items);
      setHasMore(list.hasMore);
      if (targetId) {
        const next = await post<Source>('leaveSource.detail', { id: targetId });
        if (
          detailRevision.current === revision &&
          activeDetailRef.current === targetId
        ) {
          if (!next || next.id !== targetId)
            throw new Error(at('requestFailed'));
          setDetail(next);
        }
      }
    } finally {
      if (detailRevision.current === revision) setDetailBusy(false);
    }
  };
  useEffect(() => {
    let active = true;
    setBusy(true);
    void post<{ items: typeof rows; hasMore: boolean }>('leaveSource.list', {
      status: filter,
      page,
      pageSize: 20,
    })
      .then((x) => {
        if (active) {
          setRows(x.items);
          setHasMore(x.hasMore);
        }
      })
      .catch((e) => {
        if (active)
          setError(e instanceof Error ? e : Error(at('requestFailed')));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.companyId, filter, page]);
  useEffect(() => {
    detailRevision.current++;
    activeDetailRef.current = selectedId;
    setDetail(null);
    setActiveDetailId(selectedId);
  }, [ctx.companyId, ctx.userId, selectedId]);
  useEffect(() => {
    const revision = ++detailRevision.current;
    let active = true;
    if (!activeDetailId) {
      setDetailBusy(false);
      return () => {
        active = false;
      };
    }
    setDetailBusy(true);
    void post<Source>('leaveSource.detail', { id: activeDetailId })
      .then((x) => {
        if (
          active &&
          detailRevision.current === revision &&
          activeDetailRef.current === activeDetailId
        ) {
          if (!x || x.id !== activeDetailId)
            throw new Error(at('requestFailed'));
          setDetail(x);
        }
      })
      .catch((e) => {
        if (active && detailRevision.current === revision)
          setError(e instanceof Error ? e : Error(at('requestFailed')));
      })
      .finally(() => {
        if (active && detailRevision.current === revision) setDetailBusy(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.companyId, ctx.userId, activeDetailId, detailEpoch]);
  useEffect(() => {
    setDecisionReason('');
    setDecisionConfirmed(false);
    setCancelReason('');
    setCancelConfirmed(false);
    dispatchCash({ type: 'reset' });
  }, [detail?.id]);
  const readPreview = async () => {
    const revision = ++previewRevision.current;
    const capturedRequestId = requestId.trim();
    setPreviewBusy(true);
    setPreview(null);
    setError(null);
    try {
      const next = await post<Preview>('leaveSource.preview', {
        kind: 'late_leave',
        requestId: capturedRequestId,
      });
      if (previewRevision.current === revision) setPreview(next);
    } catch (e) {
      if (previewRevision.current === revision)
        setError(e instanceof Error ? e : Error(at('requestFailed')));
    } finally {
      if (previewRevision.current === revision) setPreviewBusy(false);
    }
  };
  const run = async (
    action: any,
    data: Record<string, unknown>,
    target?: string
  ) => {
    setError(null);
    try {
      await ops.run(action, data, target);
      if (action === 'leaveSource.draft.create') setPreview(null);
      setDecisionConfirmed(false);
      setCancelConfirmed(false);
      setReturnConfirmed(false);
      setReverseConfirmed(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e : Error(at('requestFailed')));
    }
  };
  const blocked =
    busy || detailBusy || previewBusy || ops.busy || ops.unresolved;
  const cents = parseMoney(amountText),
    settlement = detail?.currentSettlement;
  return (
    <section className="space-y-5 rounded-lg border p-5">
      <h2 className="text-lg font-semibold">{at('leaveSourceTitle')}</h2>
      <Notice>{at('leaveSourceHelp')}</Notice>
      <div className="space-y-3 rounded border p-4">
        <Entry
          label="leaveSourceRequestId"
          value={requestId}
          onChange={(v) => {
            previewRevision.current++;
            setPreviewBusy(false);
            setRequestId(v);
            setPreview(null);
          }}
          maxLength={100}
        />
        <Button
          variant="outline"
          disabled={blocked || !requestId.trim()}
          onClick={() => void readPreview()}
        >
          {at('preview')}
        </Button>
        {preview && (
          <>
            <p>
              {at('leaveSourceEstimate')}:{' '}
              {preview.preliminaryEstimate
                ? amount(preview.preliminaryEstimate.signedDeltaCents)
                : at('unavailable')}
            </p>
            <Notice>
              {at(
                preview.preliminaryEstimate
                  ? 'leaveSourceDraftHelp'
                  : 'leaveSourceUnsupported'
              )}
            </Notice>
            <Note
              label="reason"
              value={draftReason}
              onChange={setDraftReason}
            />
            <Button
              disabled={blocked || !draftReason.trim()}
              onClick={() =>
                void run('leaveSource.draft.create', {
                  intent: { kind: 'late_leave', requestId: requestId.trim() },
                  expectedSourceFingerprint: preview.sourceFingerprint,
                  reason: draftReason,
                })
              }
            >
              {at('saveDraft')}
            </Button>
          </>
        )}
      </div>
      <Select
        label="status"
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setPage(1);
        }}
      >
        {['draft', 'approved', 'cancelled'].map((s) => (
          <option key={s} value={s}>
            {at('status.' + s)}
          </option>
        ))}
      </Select>
      <div className="space-y-2">
        {rows.map((r) => (
          <Button
            variant="outline"
            key={r.id}
            disabled={ops.busy || ops.unresolved}
            onClick={() => {
              detailRevision.current++;
              activeDetailRef.current = r.id;
              setDetail(null);
              setError(null);
              setActiveDetailId(r.id);
              setDetailEpoch((value) => value + 1);
            }}
          >
            {r.requestId} · {at('status.' + r.status)}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          disabled={blocked || page <= 1}
          onClick={() => setPage(page - 1)}
        >
          {t('leave.previous')}
        </Button>
        <span>{page}</span>
        <Button
          variant="outline"
          disabled={blocked || !hasMore}
          onClick={() => setPage(page + 1)}
        >
          {t('leave.next')}
        </Button>
      </div>
      {detail && (
        <div className="space-y-3 rounded border p-4">
          <p>
            {at('leaveSourceRequestId')}: {detail.requestId}
          </p>
          <p>
            {at('status')}: {at('status.' + detail.status)}
          </p>
          {detail.postingId && detail.sourcePostingFingerprint && (
            <LeaveSourceMonth
              key={
                detail.id +
                ':' +
                (detail.monthAssignment?.id ?? 'new') +
                ':' +
                (detail.monthAssignment?.version ?? 0) +
                ':' +
                (detail.monthRevocation?.id ?? '') +
                ':' +
                (detail.monthRevocation?.version ?? 0)
              }
              ctx={ctx}
              postingId={detail.postingId}
              fingerprint={detail.sourcePostingFingerprint}
              assignment={detail.monthAssignment}
              canPropose={detail.canProposeMonth}
              canApprove={detail.canApproveMonth}
              canCancel={detail.canCancelMonth}
              revocation={detail.monthRevocation}
              history={detail.monthHistory}
              canProposeRevocation={detail.canProposeMonthRevocation}
              canApproveRevocation={detail.canApproveMonthRevocation}
              canCancelRevocation={detail.canCancelMonthRevocation}
              onRefresh={() =>
                void load().catch((e) =>
                  setError(e instanceof Error ? e : Error(at('requestFailed')))
                )
              }
            />
          )}
          {detail.postingId && detail.canManageSourcePublication && (
            <LeaveSourceDisclosure
              key={detail.id}
              ctx={ctx}
              postingId={detail.postingId}
              publication={detail.sourcePublication}
              onRefresh={() =>
                void load().catch((e) =>
                  setError(e instanceof Error ? e : Error(at('requestFailed')))
                )
              }
            />
          )}
          {detail.preliminaryEstimate && (
            <p>
              {at('leaveSourceEstimate')}:{' '}
              {amount(detail.preliminaryEstimate.signedDeltaCents)}
            </p>
          )}
          {detail.status === 'draft' && (
            <>
              <Notice>
                {at(
                  detail.canApprove
                    ? 'leaveSourceReviewHelp'
                    : 'leaveSourceUnsupported'
                )}
              </Notice>
              {detail.canApprove && (
                <section
                  className="space-y-3 rounded border p-3"
                  aria-label={at('approve')}
                >
                  <Note
                    label="reason"
                    value={decisionReason}
                    onChange={(v) => {
                      setDecisionReason(v);
                      setDecisionConfirmed(false);
                    }}
                  />
                  <Toggle
                    checked={decisionConfirmed}
                    onChange={setDecisionConfirmed}
                    label={at('confirmAction')}
                  />
                  <Button
                    disabled={
                      blocked || !decisionConfirmed || !decisionReason.trim()
                    }
                    onClick={() =>
                      void run(
                        'leaveSource.approve',
                        {
                          id: detail.id,
                          version: detail.version,
                          expectedSourceFingerprint: detail.sourceFingerprint,
                          reason: decisionReason,
                        },
                        detail.id
                      )
                    }
                  >
                    {at('approve')}
                  </Button>
                </section>
              )}
              <section
                className="space-y-3 rounded border p-3"
                aria-label={at('cancelDraft')}
              >
                <Note
                  label="reason"
                  value={cancelReason}
                  onChange={(v) => {
                    setCancelReason(v);
                    setCancelConfirmed(false);
                  }}
                />
                <Toggle
                  checked={cancelConfirmed}
                  onChange={setCancelConfirmed}
                  label={at('confirmAction')}
                />
                <Button
                  variant="outline"
                  disabled={blocked || !cancelConfirmed || !cancelReason.trim()}
                  onClick={() =>
                    void run(
                      'leaveSource.draft.cancel',
                      {
                        id: detail.id,
                        version: detail.version,
                        reason: cancelReason,
                      },
                      detail.id
                    )
                  }
                >
                  {at('cancelDraft')}
                </Button>
              </section>
            </>
          )}
          {settlement && (
            <>
              <p>
                {at('recoverable')}: {amount(settlement.recoverableCents)} ·{' '}
                {at('returned')}: {amount(settlement.returnedCents)}
              </p>
              <Notice>{at('cashReturnHelp')}</Notice>
              {settlement.canRecordReturn && (
                <div className="space-y-3">
                  <Field label={at('amount')}>
                    <Input
                      inputMode="decimal"
                      value={amountText}
                      onChange={(e) => {
                        setAmount(e.target.value);
                        setReturnConfirmed(false);
                      }}
                    />
                  </Field>
                  <Entry
                    label="occurredOn"
                    type="date"
                    value={returnDate}
                    onChange={(v) => {
                      setReturnDate(v);
                      setReturnConfirmed(false);
                    }}
                  />
                  <Select
                    label="method"
                    value={method}
                    onChange={(v) => {
                      setMethod(v as typeof method);
                      setReturnConfirmed(false);
                    }}
                  >
                    {['cash', 'bank_transfer', 'other'].map((v) => (
                      <option key={v} value={v}>
                        {at('method.' + v)}
                      </option>
                    ))}
                  </Select>
                  <Entry
                    label="reference"
                    value={reference}
                    onChange={(v) => {
                      setReference(v);
                      setReturnConfirmed(false);
                    }}
                  />
                  <Note
                    label="reason"
                    value={returnReason}
                    onChange={(v) => {
                      setReturnReason(v);
                      setReturnConfirmed(false);
                    }}
                  />
                  <Toggle
                    checked={returnConfirmed}
                    onChange={setReturnConfirmed}
                    label={at('confirmActualCashReturn')}
                  />
                  <Button
                    disabled={
                      blocked ||
                      !returnConfirmed ||
                      !validDate(returnDate) ||
                      !returnReason.trim() ||
                      cents === null ||
                      cents <= 0 ||
                      cents > settlement.recoverableCents
                    }
                    onClick={() =>
                      void run(
                        'cashReturn.source.create',
                        {
                          postingId: detail.postingId,
                          lineageVersion: settlement.version,
                          amountCents: cents,
                          occurredOn: returnDate,
                          method,
                          reference,
                          reason: returnReason,
                        },
                        detail.id
                      )
                    }
                  >
                    {at('recordCashReturn')}
                  </Button>
                </div>
              )}
              <h3 className="font-medium">{at('cashReturns')}</h3>
              {detail.sourceReturns.map((r) => (
                <div key={r.id} className="space-y-2 rounded border p-3">
                  <p>
                    {at('cashKind.' + r.kind)} · {amount(r.amountCents)} ·{' '}
                    {r.occurredOn} · {at('status.' + r.status)}
                  </p>
                  {r.canReverse && (
                    <>
                      <Button
                        variant="outline"
                        disabled={blocked}
                        onClick={() => {
                          setReversal(r.id);
                          setReverseDate('');
                          setReverseReason('');
                          setReverseConfirmed(false);
                        }}
                      >
                        {at('reverseCashReturn')}
                      </Button>
                      {reversal === r.id && (
                        <div className="space-y-2">
                          <Notice>{at('reverseReturnHelp')}</Notice>
                          <Entry
                            label="occurredOn"
                            type="date"
                            value={reverseDate}
                            onChange={(v) => {
                              setReverseDate(v);
                              setReverseConfirmed(false);
                            }}
                          />
                          <Note
                            label="reason"
                            value={reverseReason}
                            onChange={(v) => {
                              setReverseReason(v);
                              setReverseConfirmed(false);
                            }}
                          />
                          <Toggle
                            checked={reverseConfirmed}
                            onChange={setReverseConfirmed}
                            label={at('confirmAction')}
                          />
                          <Button
                            disabled={
                              blocked ||
                              !reverseConfirmed ||
                              !validDate(reverseDate) ||
                              !reverseReason.trim()
                            }
                            onClick={() =>
                              void run(
                                'cashReturn.source.reverse',
                                {
                                  id: r.id,
                                  version: r.version,
                                  lineageVersion: settlement.version,
                                  occurredOn: reverseDate,
                                  reason: reverseReason,
                                },
                                detail.id
                              )
                            }
                          >
                            {at('confirm')}
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
      <ErrorNotice error={error} />
    </section>
  );
}
