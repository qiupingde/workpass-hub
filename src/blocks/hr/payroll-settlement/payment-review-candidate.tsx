import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { ApiError, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { calendarDate, ErrorNotice, money, Notice, pt } from './common';
import {
  parseReviewPending,
  reviewPendingMatchesSession,
  reviewSessionKey,
  reviewStorageKey,
  snapshotReviewPending,
  type ReviewAction,
  type ReviewIdentity,
  type ReviewPending,
} from './payment-review-recovery';
import {
  reviewExtra,
  reviewRecoveryHelp,
  reviewStatus,
  reviewStoragePrivacy,
  reviewText as t,
} from './payment-review-text';
import { usePayrollWrite } from './use-payroll';

const itemSchema = z.object({
  id: z.string().min(1),
  personName: z.string().nullable(),
  personId: z.string().min(1),
  payrollId: z.string().min(1),
  amountCents: z.number().int().positive(),
  paidOn: z.string(),
  method: z.string(),
  reference: z.string(),
  status: z.enum(['pending', 'posted', 'cancelled', 'rejected']),
  version: z.number().int().positive(),
  identityEligibleToApprove: z.boolean(),
  identityEligibleToCancel: z.boolean(),
});
const queueSchema = z.object({
  enabled: z.boolean(),
  settingVersion: z.number().int().nonnegative(),
  canManageSettings: z.boolean(),
  truncated: z.boolean(),
  items: z.array(itemSchema).max(100),
});
type Queue = z.infer<typeof queueSchema>;
type ReviewContext = {
  mode: 'checking' | 'unavailable' | 'blocked' | 'disabled' | 'enabled';
  queue: Queue | null;
  unresolved: boolean;
  busy: boolean;
  error: unknown;
  retry: () => Promise<void>;
  run: (action: ReviewAction, data: Record<string, unknown>) => Promise<void>;
  refresh: () => void;
  locked: boolean;
  canAct: () => boolean;
  recoveryPresent: boolean;
};
const context = createContext<ReviewContext | null>(null);
export const usePaymentReview = () => useContext(context);

export function PaymentReviewProvider({
  identity,
  isCurrent,
  children,
}: {
  identity: ReviewIdentity;
  isCurrent: () => boolean;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const active = useRef(true),
    pendingRef = useRef<ReviewPending | null>(null),
    running = useRef(false);
  const [loaded, setLoaded] = useState(false),
    [broken, setBroken] = useState(false),
    [pending, setPending] = useState<ReviewPending | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const key =
    typeof window === 'undefined'
      ? ''
      : reviewStorageKey(window.location.origin, identity);
  useEffect(() => {
    active.current = true;
    try {
      const text = sessionStorage.getItem(key);
      if (text) {
        const request = parseReviewPending(text, identity);
        pendingRef.current = request;
        setPending(request);
      }
    } catch {
      setBroken(true);
    }
    setLoaded(true);
    return () => {
      active.current = false;
    };
  }, [key]);
  const q = useQuery({
    queryKey: [
      'payment-review-candidate',
      identity.userId,
      identity.sessionId,
      identity.companyId,
    ],
    queryFn: async ({ signal }) =>
      queueSchema.parse(
        await apiPost(
          '/api/hr/command',
          {
            companyId: identity.companyId,
            action: 'payment.review.list',
            data: {},
          },
          { signal, headers: { 'X-WorkPass-Session-Id': identity.sessionId } }
        )
      ),
    enabled: !!identity.userId && !!identity.sessionId && !!identity.companyId,
    retry: false,
    gcTime: 0,
  });
  const missing =
    q.error instanceof ApiError &&
    q.error.responseValidated &&
    q.error.httpStatus === 404;
  const mode: ReviewContext['mode'] = !isCurrent()
    ? 'blocked'
    : q.isPending || q.isFetching
      ? 'checking'
      : q.error
        ? missing
          ? 'unavailable'
          : 'blocked'
        : q.data?.enabled
          ? 'enabled'
          : 'disabled';
  const valid = () => active.current && isCurrent();
  const execute = async (request: ReviewPending) => {
    if (
      !valid() ||
      running.current ||
      !reviewPendingMatchesSession(request, identity) ||
      !q.data ||
      q.error ||
      q.isFetching
    )
      throw Error(t('identity'));
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await apiPost<unknown>(
        '/api/hr/command',
        {
          companyId: request.companyId,
          action: request.action,
          data: request.data,
        },
        { headers: { 'X-WorkPass-Session-Id': identity.sessionId } }
      );
      if (
        !result ||
        typeof result !== 'object' ||
        typeof (result as { id?: unknown }).id !== 'string' ||
        !(result as { id: string }).id
      )
        throw Error(t('unknown'));
      if (!valid()) return;
      const stored = sessionStorage.getItem(key);
      if (
        !stored ||
        JSON.stringify(parseReviewPending(stored, identity)) !==
          JSON.stringify(request)
      )
        throw Error(t('unknown'));
      sessionStorage.removeItem(key);
      pendingRef.current = null;
      setPending(null);
      await Promise.all([
        client.invalidateQueries({
          queryKey: [
            'payment-review-candidate',
            identity.userId,
            identity.sessionId,
            identity.companyId,
          ],
        }),
        client.invalidateQueries({
          queryKey: ['payroll-settlement', identity.userId, identity.companyId],
        }),
      ]);
    } catch (e) {
      if (valid()) setError(e);
      throw e;
    } finally {
      running.current = false;
      if (valid()) setBusy(false);
    }
  };
  const run = async (action: ReviewAction, data: Record<string, unknown>) => {
    if (
      typeof window !== 'undefined' &&
      !window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      )
    )
      throw Error(t('unknown'));
    if (
      !loaded ||
      broken ||
      pendingRef.current ||
      running.current ||
      !valid() ||
      !q.data ||
      q.error ||
      q.isFetching
    )
      throw Error(t('unknown'));
    running.current = true;
    setBusy(true);
    let request: ReviewPending;
    try {
      const requestKey = await reviewSessionKey(
        identity.sessionId,
        crypto.randomUUID()
      );
      if (!valid()) throw Error(t('identity'));
      request = snapshotReviewPending(identity, action, data, requestKey);
      try {
        sessionStorage.setItem(key, JSON.stringify(request));
      } catch {
        setBroken(true);
        throw Error(t('storage'));
      }
    } catch (e) {
      running.current = false;
      if (valid()) {
        setBusy(false);
        setError(e);
      }
      throw e;
    }
    pendingRef.current = request;
    setPending(request);
    running.current = false;
    await execute(request);
  };
  const retry = async () => {
    if (pendingRef.current) await execute(pendingRef.current);
  };
  const locked =
    !loaded ||
    broken ||
    (!!pending && !reviewPendingMatchesSession(pending, identity));
  const visibleQueue =
    isCurrent() && !q.error && !q.isFetching ? (q.data ?? null) : null;
  const canAct = () =>
    valid() &&
    loaded &&
    !broken &&
    !pendingRef.current &&
    !running.current &&
    !q.isPending &&
    !q.isFetching &&
    (!q.error || missing);
  return (
    <context.Provider
      value={{
        mode,
        queue: visibleQueue,
        unresolved: locked || !!pending,
        busy,
        error,
        retry,
        run,
        locked,
        refresh: () => void q.refetch(),
        canAct,
        recoveryPresent: loaded && (broken || !!pending),
      }}
    >
      {children}
    </context.Provider>
  );
}

export function PaymentReviewPanel({
  openPayroll,
}: {
  openPayroll: (id: string) => void;
}) {
  const state = usePaymentReview();
  const payroll = usePayrollWrite();
  const [settingReason, setSettingReason] = useState(''),
    [settingConfirmed, setSettingConfirmed] = useState(''),
    [decisionReason, setDecisionReason] = useState(''),
    [decisionId, setDecisionId] = useState(''),
    [approvalId, setApprovalId] = useState('');
  if (!state) return null;
  if (!state.queue)
    return state.recoveryPresent ? (
      <p role="alert">{reviewRecoveryHelp()}</p>
    ) : null;
  const disabled =
    state.busy || state.unresolved || payroll.busy || payroll.unresolved;
  const settingSignature = state.queue
    ? `${state.queue.settingVersion}:${state.queue.enabled}`
    : '';
  const submit = async (
    action: ReviewAction,
    data: Record<string, unknown>,
    clear: () => void
  ) => {
    try {
      await state.run(action, data);
      clear();
    } catch {}
  };
  return (
    <details className="space-y-4 rounded-xl border p-4">
      <summary className="cursor-pointer font-semibold">{t('title')}</summary>
      <div className="space-y-4 pt-4">
        <Notice>{t('storage')}</Notice>
        <Notice>{reviewStoragePrivacy()}</Notice>
        {state.unresolved && (
          <div role="alert" className="space-y-2">
            <p>{state.locked ? t('identity') : t('unknown')}</p>
            <p>{reviewRecoveryHelp()}</p>
            {!state.locked && state.queue && (
              <Button
                variant="outline"
                disabled={state.busy}
                onClick={() => void state.retry().catch(() => {})}
              >
                {t('retry')}
              </Button>
            )}
          </div>
        )}
        <ErrorNotice error={state.error} />
        {!state.queue ? (
          <p>{t('unavailable')}</p>
        ) : (
          <>
            <p>{state.queue.enabled ? t('on') : t('off')}</p>
            {state.queue.canManageSettings && (
              <div className="space-y-2 rounded border p-3">
                <label
                  className="block text-sm"
                  htmlFor="payment-review-setting-reason"
                >
                  {t('reason')}
                </label>
                <Input
                  id="payment-review-setting-reason"
                  value={settingReason}
                  maxLength={500}
                  onChange={(e) => {
                    setSettingReason(e.target.value);
                    setSettingConfirmed('');
                  }}
                  disabled={disabled}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={
                      !!settingSignature &&
                      settingConfirmed === settingSignature
                    }
                    onChange={(e) =>
                      setSettingConfirmed(
                        e.target.checked ? settingSignature : ''
                      )
                    }
                    disabled={disabled}
                  />
                  {reviewExtra('confirmSetting')}
                </label>
                <Button
                  variant="outline"
                  disabled={
                    disabled ||
                    !settingReason.trim() ||
                    !settingSignature ||
                    settingConfirmed !== settingSignature
                  }
                  onClick={() =>
                    void submit(
                      'payment.review.settings',
                      {
                        enabled: !state.queue!.enabled,
                        version: state.queue!.settingVersion,
                        reason: settingReason.trim(),
                      },
                      () => {
                        setSettingReason('');
                        setSettingConfirmed('');
                      }
                    )
                  }
                >
                  {state.queue.enabled
                    ? reviewExtra('disable')
                    : reviewExtra('enable')}
                </Button>
              </div>
            )}
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t('queue')}</h3>
              <Button
                variant="outline"
                disabled={state.busy}
                onClick={state.refresh}
              >
                {t('refresh')}
              </Button>
            </div>
            <Notice>{t('advisory')}</Notice>
            {state.queue.truncated && <Notice>{t('truncated')}</Notice>}
            {!state.queue.items.length && <p>{t('empty')}</p>}
            {state.queue.items.map((item) => (
              <article key={item.id} className="space-y-2 rounded border p-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{item.personName || pt('notRecorded')}</strong>
                  <strong>{money(item.amountCents)}</strong>
                </div>
                <Button
                  variant="ghost"
                  onClick={() => openPayroll(item.payrollId)}
                >
                  {pt('open')}
                </Button>
                <p className="text-muted-foreground text-sm">
                  {calendarDate(item.paidOn)} · {pt(item.method)} ·{' '}
                  {reviewStatus(item.status)}
                </p>
                {(item.identityEligibleToApprove ||
                  item.identityEligibleToCancel) && (
                  <>
                    <label
                      className="block text-sm"
                      htmlFor={'payment-review-decision-' + item.id}
                    >
                      {t('decisionReason')}
                    </label>
                    <Input
                      id={'payment-review-decision-' + item.id}
                      value={decisionId === item.id ? decisionReason : ''}
                      maxLength={500}
                      onChange={(e) => {
                        setDecisionId(item.id);
                        setDecisionReason(e.target.value);
                      }}
                      disabled={disabled}
                    />
                    <div className="flex flex-wrap gap-2">
                      {item.identityEligibleToApprove && (
                        <>
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={
                                approvalId === `${item.id}:${item.version}`
                              }
                              onChange={(e) =>
                                setApprovalId(
                                  e.target.checked
                                    ? `${item.id}:${item.version}`
                                    : ''
                                )
                              }
                              disabled={disabled}
                            />
                            {reviewExtra('confirmApprove')}
                          </label>
                          <Button
                            disabled={
                              disabled ||
                              approvalId !== `${item.id}:${item.version}`
                            }
                            onClick={() =>
                              void submit(
                                'payment.review.approve',
                                { id: item.id, version: item.version },
                                () => {
                                  setDecisionReason('');
                                  setDecisionId('');
                                  setApprovalId('');
                                }
                              )
                            }
                          >
                            {t('approve')}
                          </Button>
                          <Button
                            variant="outline"
                            disabled={
                              disabled ||
                              decisionId !== item.id ||
                              !decisionReason.trim()
                            }
                            onClick={() =>
                              void submit(
                                'payment.review.close',
                                {
                                  id: item.id,
                                  version: item.version,
                                  decision: 'reject',
                                  reason: decisionReason.trim(),
                                },
                                () => {
                                  setDecisionReason('');
                                  setDecisionId('');
                                  setApprovalId('');
                                }
                              )
                            }
                          >
                            {t('reject')}
                          </Button>
                        </>
                      )}
                      {item.identityEligibleToCancel && (
                        <Button
                          variant="outline"
                          disabled={
                            disabled ||
                            decisionId !== item.id ||
                            !decisionReason.trim()
                          }
                          onClick={() =>
                            void submit(
                              'payment.review.close',
                              {
                                id: item.id,
                                version: item.version,
                                decision: 'cancel',
                                reason: decisionReason.trim(),
                              },
                              () => {
                                setDecisionReason('');
                                setDecisionId('');
                                setApprovalId('');
                              }
                            )
                          }
                        >
                          {t('cancel')}
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </article>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
