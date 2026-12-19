import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ReceiptText } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { Link } from '@/core/i18n/navigation';
import type { Draft } from '@/modules/hr/claims/types';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { claimToday } from '@/lib/hr-claim-date';
import { toMinorUnits } from './claims/money';
import { getLocale, localizeHref } from '@/paraglide/runtime';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import { ct } from './claims/copy';
import { decisionText } from './claims/decision-copy';
import { discardText } from './claims/discard-copy';
import { DraftEditor } from './claims/draft-editor';
import { duplicateCopy } from './claims/duplicate-copy';
import { editError, editText } from './claims/edit-copy';
import { editedDraft } from './claims/edit-draft';
import { ClaimEligibility } from './claims/eligibility';
import { claimError } from './claims/error-copy';
import {
  ClaimExpensePayments,
  expensePaymentText,
} from './claims/expense-payments';
import { claimCurrencies } from './claims/fx-currencies';
import { ClaimFxDetails } from './claims/fx-details';
import { fxEntryText as fxText } from './claims/fx-entry-copy';
import { kmToMeters, mileageText as mt } from './claims/mileage';
import { MileageEditor } from './claims/mileage-editor';
import { ClaimPolicyEditor, type ClaimCategory } from './claims/policy-editor';
import {
  parseRecoverableUploads,
  recoveryAllowsNewWork,
  recoveryQueryKey,
} from './claims/recovery';
import { recoveryCopy } from './claims/recovery-copy';
import { unlinkClaimAttachment } from './claims/unlink';
import { unlinkText } from './claims/unlink-copy';
import {
  claimView,
  initialClaimView,
  isFinanceClaimPage,
  isOwnClaimPage,
  isPayrollClaimPage,
  isPendingClaimPage,
  payrollClaimFocus,
} from './claims/view-selection';

type Boot = {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
};
type Config = {
  personId: string | null;
  capabilities: {
    create: boolean;
    readOwn?: boolean;
    review: boolean;
    readPending?: boolean;
    pendingPagination?: boolean;
    ownPagination?: boolean;
    financePagination?: boolean;
    managePolicies: boolean;
    pay: boolean;
  };
  categories: ClaimCategory[];
};
function DuplicateWarning() {
  return <strong role="alert" className="block rounded-md border border-amber-500 bg-amber-100 px-3 py-2 text-amber-950">
    {getLocale() === 'zh' ? '疑似重复收据，请核对' : 'Possible duplicate receipt — please verify'}
  </strong>;
}

function ClaimId({id}: {id: string}) {
  return <code className="text-muted-foreground text-xs" title={id}>{getLocale() === 'zh' ? '报销单号' : 'Claim ID'} {id.slice(0, 12)}</code>;
}

type Summary = {
  hasPossibleDuplicate?: boolean;
  id: string;
  personName: string | null;
  status: string;
  version: number;
  amountCents: number;
  currency: string;
  display: { nameResolution: { text: string } };
};
type Detail = Summary & {
  category: string;
  reason?: string;
  paidCents: number;
  allocatedCents: number;
  draft: Draft;
  attachments: { id: string; mimeType: string; bytes: number; state: string }[];
  capabilities: {
    edit: boolean;
    discardDraft?: boolean;
    submit: boolean;
    withdraw?: boolean;
    review: boolean;
    refreshPolicy: boolean;
  };
};
type Ack = { id: string; version: number; attachmentId?: string };
const query = (
  companyId: string,
  view: string,
  extra: Record<string, string> = {}
) =>
  '/api/hr/claims?' +
  new URLSearchParams({ companyId, view, locale: getLocale(), ...extra });
const status = (value: string) =>
  ct(
    (
      {
        draft: 35,
        submitted: 36,
        approved: 37,
        rejected: 38,
        withdrawn: 39,
        partially_paid: 40,
        paid: 41,
      } as Record<string, number>
    )[value] ?? 26
  );
const money = (cents: number, currency: string) => {
  const formatter = new Intl.NumberFormat(getLocale(), {
    style: 'currency',
    currency,
  });
  return formatter.format(
    cents / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2)
  );
};
const displayDate = (date: string) =>
  new Intl.DateTimeFormat(getLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
const control = 'border-input bg-background w-full rounded-md border px-3 py-2';
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function CompanyClaims({
  companyId,
  userId,
  sessionId,
  onLock,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  onLock: (locked: boolean) => void;
}) {
  const [version, setVersion] = useState(0),
    [selected, setSelected] = useState(''),
    [view, setView] = useState<'own' | 'review' | 'finance'>(() =>
      initialClaimView(
        typeof window === 'undefined' ? '' : window.location.search
      )
    );
  const [focus, setFocus] = useState(() =>
    payrollClaimFocus(
      typeof window === 'undefined' ? '' : window.location.search
    )
  );
  const [focusCursor, setFocusCursor] = useState<{
    createdAt: number;
    id: string;
  } | null>(null);
  const [paymentLocked, setPaymentLocked] = useState(false);
  const [category, setCategory] = useState(''),
    [date, setDate] = useState(''),
    [merchant, setMerchant] = useState(''),
    [number, setNumber] = useState(''),
    [amount, setAmount] = useState(''),
    [distance, setDistance] = useState(''),
    [route, setRoute] = useState(''),
    [purpose, setPurpose] = useState(''),
    [confirm, setConfirm] = useState(false),
    [receiptCurrency, setReceiptCurrency] = useState(''),
    [fxSource, setFxSource] = useState(''),
    [fxTarget, setFxTarget] = useState(''),
    [fxReference, setFxReference] = useState(''),
    [fxConfirmed, setFxConfirmed] = useState(false),
    [reason, setReason] = useState(''),
    [duplicateExplanation, setDuplicateExplanation] = useState('');
  const [editingVersion, setEditingVersion] = useState<number | null>(null);
  const [receiptIndex, setReceiptIndex] = useState(0);
  const [file, setFile] = useState<File | null>(null),
    [token, setToken] = useState(''),
    [attachment, setAttachment] = useState(''),
    [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false),
    [error, setError] = useState('');
  const pending = useRef<{
    run: () => Promise<unknown>;
    done: (result: any) => void;
    uncertain: boolean;
  } | null>(null);
  const executing = useRef(false);
  useEffect(() => {
    onLock(busy || unknown || paymentLocked);
    return () => onLock(false);
  }, [busy, unknown, paymentLocked, onLock]);
  useEffect(() => {
    if (!busy && !unknown) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, unknown]);
  const config = useQuery({
    queryKey: [
      'claims-config',
      userId,
      sessionId,
      companyId,
      version,
      getLocale(),
    ],
    queryFn: ({ signal }) =>
      apiGet<Config>(query(companyId, 'configuration'), { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }),
    placeholderData: (previous) => previous,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const [boundPerson, setBoundPerson] = useState<string | null | undefined>(
    undefined
  );
  const bindingMismatch = !!config.data && boundPerson !== config.data.personId;
  useEffect(() => {
    if (!config.data || boundPerson === config.data.personId) return;
    if (boundPerson !== undefined) {
      setSelected('');
      setFocusCursor(null);
      setToken('');
      setAttachment('');
      setFile(null);
      setEditingVersion(null);
    }
    setBoundPerson(config.data.personId);
  }, [config.data?.personId, boundPerson]);
  const currentView = claimView(view, config.data);
  const focusValue = focus === 'invalid' ? null : focus;
  const canReadPending =
    config.data?.capabilities.readPending ??
    config.data?.capabilities.review ??
    false;
  const list = useQuery({
    queryKey: [
      'claims-list',
      userId,
      sessionId,
      companyId,
      currentView,
      config.data?.personId,
      config.data?.capabilities.pendingPagination,
      config.data?.capabilities.ownPagination,
      config.data?.capabilities.financePagination,
      focus,
      focusCursor,
      version,
      getLocale(),
    ],
    queryFn: async ({ signal }) => {
      if (
        currentView === 'finance' &&
        config.data?.capabilities.financePagination
      ) {
        const result = await apiGet<{
          companyId: string;
          items: Summary[];
          nextCursor: { createdAt: number; id: string } | null;
        }>(
          query(
            companyId,
            'finance-page',
            focusCursor
              ? {
                  cursorAt: String(focusCursor.createdAt),
                  cursorId: focusCursor.id,
                }
              : {}
          ),
          { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
        );
        if (!isFinanceClaimPage(result, companyId, focusCursor))
          throw new Error('Invalid finance claims response');
        return result;
      }
      if (currentView === 'own' && config.data?.capabilities.ownPagination) {
        const result = await apiGet<{
          companyId: string;
          personId: string;
          items: Summary[];
          nextCursor: { createdAt: number; id: string } | null;
        }>(
          query(
            companyId,
            'own-page',
            focusCursor
              ? {
                  cursorAt: String(focusCursor.createdAt),
                  cursorId: focusCursor.id,
                }
              : {}
          ),
          { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
        );
        if (
          !config.data.personId ||
          !isOwnClaimPage(result, companyId, config.data.personId)
        )
          throw new Error('Invalid own claims response');
        return result;
      }
      if (
        currentView === 'review' &&
        !focusValue &&
        config.data?.capabilities.pendingPagination
      ) {
        const result = await apiGet<{
          companyId: string;
          items: Summary[];
          nextCursor: { createdAt: number; id: string } | null;
        }>(
          query(
            companyId,
            'pending-page',
            focusCursor
              ? {
                  cursorAt: String(focusCursor.createdAt),
                  cursorId: focusCursor.id,
                }
              : {}
          ),
          { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
        );
        if (!isPendingClaimPage(result, companyId))
          throw new Error('Invalid pending claims response');
        return result;
      }
      if (currentView !== 'review' || !focusValue)
        return {
          items: await apiGet<Summary[]>(query(companyId, currentView), { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }),
          nextCursor: null,
        };
      const result = await apiGet<{
        personId: string;
        startMonth: string;
        endMonth: string;
        items: (Summary & { personId: string })[];
        nextCursor: { createdAt: number; id: string } | null;
      }>(
        query(companyId, 'payroll-pending', {
          ...focusValue,
          ...(focusCursor
            ? {
                cursorAt: String(focusCursor.createdAt),
                cursorId: focusCursor.id,
              }
            : {}),
        }),
        { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
      );
      if (!isPayrollClaimPage(result, focusValue))
        throw new Error('Invalid focused claims response');
      return result;
    },
    enabled:
      !!config.data &&
      !bindingMismatch &&
      !(currentView === 'review' && focus === 'invalid') &&
      !(focus && currentView !== 'review') &&
      (currentView === 'own'
        ? !!config.data.personId && (config.data.capabilities.readOwn ?? true)
        : currentView === 'finance'
          ? config.data.capabilities.pay
          : canReadPending),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const detail = useQuery({
    queryKey: [
      'claims-detail',
      userId,
      sessionId,
      companyId,
      config.data?.personId,
      selected,
      version,
      getLocale(),
    ],
    queryFn: ({ signal }) =>
      apiGet<Detail>(query(companyId, 'detail', { id: selected }), { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }),
    enabled: !!selected && !bindingMismatch,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const duplicates = useQuery({
    queryKey: [
      'claims-duplicates',
      userId,
      sessionId,
      companyId,
      selected,
      version,
    ],
    queryFn: ({ signal }) =>
      apiGet<{ hasPossibleDuplicate: boolean }>(
        query(companyId, 'duplicates', { id: selected }),
        { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
      ),
    enabled: !!selected && !bindingMismatch && !!detail.data?.capabilities.edit,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  // Each query is scoped to the current authenticated session, company and
  // draft. Do not reuse old results while a different draft is loading.
  const recoverable = useQuery({
    queryKey: recoveryQueryKey(userId, sessionId, companyId, selected, version),
    queryFn: async ({ signal }) =>
      parseRecoverableUploads(
        await apiGet<unknown>(
          '/api/hr/claim-receipts?' +
            new URLSearchParams({
              companyId,
              requestId: selected,
              view: 'unlinked',
            }),
          { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
        )
      ),
    enabled: !!selected && !bindingMismatch && !!detail.data?.capabilities.edit,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const recoveryReady = recoverable.isSuccess && !recoverable.isFetching;
  useEffect(() => {
    setDuplicateExplanation('');
    setFile(null);
    setToken('');
    setAttachment('');
    setReceiptIndex(0);
  }, [selected]);
  const clearFocus = () => {
    setFocus(null);
    setFocusCursor(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      for (const key of ['personId', 'startMonth', 'endMonth'])
        url.searchParams.delete(key);
      window.history.replaceState(window.history.state, '', url);
    }
  };
  const refresh = () => {
    setFocusCursor(null);
    setVersion((v) => v + 1);
  };
  async function execute(task: {
    run: () => Promise<unknown>;
    done: (result: any) => void;
    uncertain: boolean;
  }) {
    if (executing.current || (pending.current && pending.current !== task))
      return;
    executing.current = true;
    pending.current = task;
    setBusy(true);
    setError('');
    try {
      const result = await task.run();
      pending.current = null;
      setUnknown(false);
      task.done(result);
      refresh();
    } catch (e) {
      const definite =
        e instanceof ApiError &&
        e.responseValidated &&
        !!e.httpStatus &&
        e.httpStatus >= 400 &&
        e.httpStatus < 500;
      if (definite && !task.uncertain) {
        pending.current = null;
        setError((e instanceof ApiError && e.message) || 'UNKNOWN');
        setUnknown(false);
      } else {
        task.uncertain = true;
        setUnknown(true);
      }
    } finally {
      executing.current = false;
      setBusy(false);
    }
  }
  function command(
    action: string,
    input: Record<string, unknown>,
    done: (result: Ack) => void = () => {}
  ) {
    const frozen = { ...input, operationKey: crypto.randomUUID() };
    void execute({
      run: () =>
        apiPost<Ack>('/api/hr/claims', { companyId, action, input: frozen }, {signal: AbortSignal.timeout(45000)}),
      done,
      uncertain: false,
    });
  }
  function create() {
    if (date > claimToday()) return setError('FUTURE_EXPENSE_DATE');
    const c = config.data?.categories.find((x) => x.category === category);
    if (c?.definition.mode === 'mileage') {
      const meters = kmToMeters(distance);
      if (!meters || !date || !route.trim() || !purpose.trim()) {
        setError('INVALID_MILEAGE');
        return;
      }
      command(
        'draft.create',
        {
          personId: config.data?.personId,
          category,
          draft: {
            purpose: purpose.trim(),
            receipts: [],
            mileage: { meters, occurredOn: date, route: route.trim() },
          },
        },
        (r) => setSelected(r.id)
      );
      return;
    }
    if (!c) {
      setError('UNKNOWN');
      return;
    }
    const receipt = {
      occurredOn: date,
      merchant,
      receiptNumber: number,
      originalCurrency: receiptCurrency || c.currency,
      originalCents: 0,
      entryMode: 'manual' as const,
      confirmedFields: confirm,
      attachmentIds: [],
    };
    if (!toMinorUnits(amount, receipt.originalCurrency)) return setError('INVALID_AMOUNT');
    const draft = editedDraft(
      { purpose, receipts: [] },
      purpose,
      [{ receipt, amount, fxSource, fxTarget, fxReference, fxConfirmed }],
      c.currency
    );
    if (!draft) {
      setError(
        receipt.originalCurrency !== c.currency && !fxConfirmed
          ? 'FX_CONFIRMATION_REQUIRED'
          : 'UNKNOWN'
      );
      return;
    }
    command(
      'draft.create',
      {
        personId: config.data?.personId,
        category,
        draft,
      },
      (r) => setSelected(r.id)
    );
  }
  function upload() {
    if (
      !file || !selected
    ) return;
    if (!file.size || file.size > 3 * 1024 * 1024) return setError('RECEIPT_SIZE');
    if (
      !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)
    ) {
      setError('RECEIPT_TYPE');
      return;
    }
    const frozen = file,
      uploadId = crypto.randomUUID();
    void execute({
      run: async () => {
        const data = new FormData();
        data.set('companyId', companyId);
        data.set('requestId', selected);
        data.set('clientUploadId', uploadId);
        data.set('file', frozen);
        const response = await fetch('/api/hr/claim-receipts', {
          method: 'POST',
          body: data,
          signal: AbortSignal.timeout(45000),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || body?.code !== 0)
          throw new ApiError(
            -1,
            body?.message || '',
            undefined,
            response.status,
            undefined,
            !!body && body.code === -1 && typeof body.message === 'string'
          );
        return body.data;
      },
      done: (r: any) => setToken(r.uploadToken),
      uncertain: false,
    });
  }
  function attach() {
    if (!detail.data || !token) return;
    command(
      'attachment.add',
      { id: selected, version: detail.data.version, uploadToken: token },
      (r) => {
        setToken('');
        setAttachment(r.attachmentId || '');
      }
    );
  }
  function link() {
    if (
      !detail.data ||
      !attachment ||
      !detail.data.draft.receipts[receiptIndex]
    )
      return;
    const draft = structuredClone(detail.data.draft);
    if (
      draft.receipts.some(
        (receipt, i) =>
          i !== receiptIndex && receipt.attachmentIds.includes(attachment)
      )
    ) {
      setError('RECEIPT_ATTACHMENT_DUPLICATE');
      return;
    }
    delete draft.duplicateAcknowledgment;
    draft.receipts[receiptIndex].attachmentIds = [
      ...new Set([...draft.receipts[receiptIndex].attachmentIds, attachment]),
    ];
    command(
      'draft.edit',
      { id: selected, version: detail.data.version, draft },
      () => setAttachment('')
    );
  }
  async function download(id: string) {
    try {
      const response = await fetch(
        '/api/hr/claim-receipts?' +
          new URLSearchParams({ companyId, requestId: selected, id })
      );
      if (!response.ok) throw Error();
      const blob = await response.blob(),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'receipt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('UNKNOWN');
    }
  }
  const d = bindingMismatch ? undefined : detail.data,
    locked =
      bindingMismatch ||
      busy ||
      unknown ||
      paymentLocked ||
      config.isFetching ||
      detail.isFetching ||
      editingVersion !== null,
    unassociatedAttachment = !!d?.attachments.some(
      (item) =>
        item.state === 'active' &&
        !d.draft.receipts.some((receipt) =>
          receipt.attachmentIds.includes(item.id)
        )
    ),
    recoveryAllowsWork = recoveryAllowsNewWork({
      success: recoverable.isSuccess,
      fetching: recoverable.isFetching,
      count: recoverable.data?.length ?? 0,
      unassociated: unassociatedAttachment,
      staged: !!token || !!attachment,
    }),
    available =
      config.data?.categories.filter((c) =>
        ['receipt', 'mileage'].includes(c.definition.mode)
      ) || [];
  const selectedCategory = available.find((c) => c.category === category);
  const mileageMode = selectedCategory?.definition.mode === 'mileage';
  const originalCurrency = receiptCurrency || selectedCategory?.currency || '';
  return (
    <div className="space-y-5">
      <p className="text-muted-foreground text-sm">
        {expensePaymentText('description')}
      </p>
      {config.isPending ? (
        <p role="status">{ct(4)}</p>
      ) : config.error ? (
        <p role="alert">{ct(29)} <Button onClick={refresh}>{ct(28)}</Button></p>
      ) : (
        <>
          {unknown && (
            <div role="alert" className="rounded-lg border p-4">
              {ct(27)}{' '}
              <Button
                disabled={busy}
                onClick={() => pending.current && void execute(pending.current)}
              >
                {ct(28)}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert">
              {error === 'INVALID_MILEAGE'
                ? mt(6)
                : editError(error) || claimError(error) || ct(29)}
            </p>
          )}
          <div className="flex gap-2">
            {config.data?.personId &&
              (config.data.capabilities.readOwn ?? true) && (
                <Button
                  variant={currentView === 'own' ? 'default' : 'outline'}
                  disabled={locked}
                  onClick={() => {
                    setView('own');
                    clearFocus();
                    setSelected('');
                    setToken('');
                  }}
                >
                  {ct(5)}
                </Button>
              )}
            {canReadPending && (
              <Button
                variant={currentView === 'review' ? 'default' : 'outline'}
                disabled={locked}
                onClick={() => {
                  setView('review');
                  setFocusCursor(null);
                  setSelected('');
                  setToken('');
                }}
              >
                {config.data?.capabilities.review
                  ? ct(6)
                  : tDynamic('hr.claims.pendingReadOnly')}
              </Button>
            )}
            {config.data?.capabilities.pay && (
              <Button
                variant={currentView === 'finance' ? 'default' : 'outline'}
                disabled={locked}
                onClick={() => {
                  setView('finance');
                  clearFocus();
                  setSelected('');
                  setToken('');
                }}
              >
                {expensePaymentText('title')}
              </Button>
            )}
            <Button variant="outline" disabled={locked} onClick={refresh}>
              {ct(22)}
            </Button>
          </div>
          {config.data?.capabilities.managePolicies && (
            <ClaimPolicyEditor
              categories={config.data.categories}
              disabled={locked}
              onPublish={(input, done) =>
                command('policy.publish', input, (r) => done(r.version))
              }
            />
          )}
          {currentView === 'own' &&
            config.data?.capabilities.create &&
            available.length > 0 && (
              <section className="space-y-4 rounded-xl border p-5">
                <h2 className="text-xl font-semibold">{ct(7)}</h2>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label={ct(8)}>
                    <select
                      className={control}
                      value={category}
                      disabled={locked}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        setReceiptCurrency('');
                        setAmount('');
                        setConfirm(false);
                        setFxSource('');
                        setFxTarget('');
                        setFxReference('');
                        setFxConfirmed(false);
                      }}
                    >
                      <option value="">{ct(43)}</option>
                      {available.map((c) => (
                        <option value={c.category} key={c.category}>
                          {c.display.nameResolution.text} ({c.currency})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={ct(9)}>
                    <input
                      className={control}
                      type="date" max={claimToday()}
                      value={date}
                      disabled={locked}
                      onChange={(e) => {
                        setDate(e.target.value);
                        setConfirm(false);
                      }}
                    />
                  </Field>
                  {mileageMode ? (
                    <>
                      <Field label={mt(4)}>
                        <input
                          className={control}
                          inputMode="decimal"
                          value={distance}
                          disabled={locked}
                          onChange={(e) => setDistance(e.target.value)}
                        />
                      </Field>
                      <Field label={mt(5)}>
                        <input
                          className={control}
                          value={route}
                          maxLength={300}
                          disabled={locked}
                          onChange={(e) => setRoute(e.target.value)}
                        />
                      </Field>
                      <p className="text-muted-foreground text-sm">{mt(7)}</p>
                    </>
                  ) : (
                    <>
                      {selectedCategory && (
                        <Field label={fxText(0)}>
                          <select
                            className={control}
                            value={originalCurrency}
                            disabled={locked}
                            onChange={(e) => {
                              setReceiptCurrency(e.target.value);
                              setAmount('');
                              setConfirm(false);
                              setFxSource('');
                              setFxTarget('');
                              setFxReference('');
                              setFxConfirmed(false);
                            }}
                          >
                            {claimCurrencies(selectedCategory.currency).map(
                              (code) => (
                                <option key={code} value={code}>
                                  {code}
                                </option>
                              )
                            )}
                          </select>
                        </Field>
                      )}
                      <Field label={ct(10)}>
                        <input
                          className={control}
                          value={merchant}
                          disabled={locked}
                          onChange={(e) => {
                            setMerchant(e.target.value);
                            setConfirm(false);
                          }}
                        />
                      </Field>
                      <Field label={ct(11)}>
                        <input
                          className={control}
                          value={number}
                          disabled={locked}
                          onChange={(e) => {
                            setNumber(e.target.value);
                            setConfirm(false);
                          }}
                        />
                      </Field>
                      <Field label={originalCurrency ? `${fxText(2)} (${originalCurrency})` : fxText(2)}>
                        <input
                          className={control}
                          type="text"
                          inputMode="decimal"
                          value={amount}
                          disabled={locked}
                          onChange={(e) => {
                            setAmount(e.target.value);
                            setConfirm(false);
                          }}
                        />
                      </Field>
                    </>
                  )}
                  <Field label={ct(13)}>
                    <input
                      className={control}
                      value={purpose}
                      disabled={locked}
                      onChange={(e) => setPurpose(e.target.value)}
                    />
                  </Field>
                </div>
                {!mileageMode &&
                  selectedCategory &&
                  originalCurrency !== selectedCategory.currency && (
                    <fieldset
                      className="space-y-3 rounded border p-3"
                      disabled={locked}
                    >
                      <legend>{fxText(1)}</legend>
                      <p className="text-muted-foreground text-sm">
                        {fxText(6)}
                      </p>
                      <div className="grid gap-3 md:grid-cols-2">
                        <Field label={originalCurrency ? `${fxText(2)} (${originalCurrency})` : fxText(2)}>
                          <input
                            className={control}
                            inputMode="decimal"
                            maxLength={20}
                            value={fxSource}
                            onChange={(e) => {
                              setFxSource(e.target.value);
                              setFxConfirmed(false);
                              setConfirm(false);
                            }}
                          />
                        </Field>
                        <Field
                          label={`${fxText(3)} (${selectedCategory.currency})`}
                        >
                          <input
                            className={control}
                            inputMode="decimal"
                            maxLength={20}
                            value={fxTarget}
                            onChange={(e) => {
                              setFxTarget(e.target.value);
                              setFxConfirmed(false);
                              setConfirm(false);
                            }}
                          />
                        </Field>
                      </div>
                      <Field label={fxText(4)}>
                        <input
                          className={control}
                          maxLength={160}
                          value={fxReference}
                          onChange={(e) => {
                            setFxReference(e.target.value);
                            setFxConfirmed(false);
                            setConfirm(false);
                          }}
                        />
                      </Field>
                      <label className="flex gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={fxConfirmed}
                          onChange={(e) => {
                            setFxConfirmed(e.target.checked);
                            if (
                              e.target.checked &&
                              error === 'FX_CONFIRMATION_REQUIRED'
                            )
                              setError('');
                          }}
                        />
                        {fxText(5)}
                      </label>
                      {error === 'FX_CONFIRMATION_REQUIRED' && (
                        <p role="alert">{claimError(error)}</p>
                      )}
                    </fieldset>
                  )}
                {config.data.personId && (
                  <ClaimEligibility
                    companyId={companyId}
                    userId={userId}
                    sessionId={sessionId}
                    personId={config.data.personId}
                    category={category}
                    date={date}
                    revision={version}
                  />
                )}
                {error === 'INVALID_MILEAGE' && <p role="alert">{mt(6)}</p>}
                {!mileageMode && (
                  <label className="flex gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={confirm}
                      disabled={locked}
                      onChange={(e) => setConfirm(e.target.checked)}
                    />
                    {ct(44)}
                  </label>
                )}
                <Button disabled={locked} onClick={create}>
                  {ct(14)}
                </Button>
              </section>
            )}
          {currentView === 'own' &&
            (!config.data?.capabilities.create || !available.length) && (
              <p>{ct(31)}</p>
            )}
          <section className="space-y-2">
            <h2 className="text-xl font-semibold">
              {currentView === 'finance'
                ? expensePaymentText('title')
                : currentView === 'review' && !config.data?.capabilities.review
                  ? tDynamic('hr.claims.pendingReadOnly')
                  : ct(currentView === 'own' ? 5 : 6)}
            </h2>
            {focus && (currentView !== 'review' || focus === 'invalid') && (
              <div role="alert">
                <p>{ct(29)}</p>
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={() => {
                    clearFocus();
                  }}
                >
                  {tDynamic('hr.claims.payrollFocusClear')}
                </Button>
              </div>
            )}
            {currentView === 'finance' && (
              <div className="space-y-2 rounded-lg border p-3">
                <p>
                  {tDynamic(
                    config.data?.capabilities.financePagination
                      ? 'hr.claims.financePageHelp'
                      : 'hr.claims.financeLegacyWarning'
                  )}
                </p>
                {focusCursor && config.data?.capabilities.financePagination && (
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      setFocusCursor(null);
                      setSelected('');
                    }}
                  >
                    {tDynamic('hr.claims.payrollFocusFirst')}
                  </Button>
                )}
              </div>
            )}
            {currentView === 'own' && (
              <div className="space-y-2 rounded-lg border p-3">
                <p>
                  {tDynamic(
                    config.data?.capabilities.ownPagination
                      ? 'hr.claims.ownPageHelp'
                      : 'hr.claims.ownLegacyWarning'
                  )}
                </p>
                {focusCursor && config.data?.capabilities.ownPagination && (
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      setFocusCursor(null);
                      setSelected('');
                    }}
                  >
                    {tDynamic('hr.claims.payrollFocusFirst')}
                  </Button>
                )}
              </div>
            )}
            {currentView === 'review' && !focus && (
              <div className="space-y-2 rounded-lg border p-3">
                <p>
                  {tDynamic(
                    config.data?.capabilities.pendingPagination
                      ? 'hr.claims.pendingPageHelp'
                      : 'hr.claims.pendingLegacyWarning'
                  )}
                </p>
                {focusCursor && config.data?.capabilities.pendingPagination && (
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      setFocusCursor(null);
                      setSelected('');
                    }}
                  >
                    {tDynamic('hr.claims.payrollFocusFirst')}
                  </Button>
                )}
              </div>
            )}
            {currentView === 'review' && focusValue && (
              <div className="space-y-2 rounded-lg border p-3">
                <p>
                  {tDynamic('hr.claims.payrollFocusHelp')}{' '}
                  {focusValue.startMonth} – {focusValue.endMonth}
                </p>
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={() => {
                    clearFocus();
                    setSelected('');
                  }}
                >
                  {tDynamic('hr.claims.payrollFocusClear')}
                </Button>
                {focusCursor && (
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      setFocusCursor(null);
                      setSelected('');
                    }}
                  >
                    {tDynamic('hr.claims.payrollFocusFirst')}
                  </Button>
                )}
              </div>
            )}
            {list.isPending && list.fetchStatus !== 'idle' ? (
              <p>{ct(4)}</p>
            ) : list.error ? (
              <p role="alert">{ct(29)}</p>
            ) : focus &&
              (currentView !== 'review' || focus === 'invalid') ? null : !list
                .data?.items.length ? (
              <p>{ct(23)}</p>
            ) : (
              list.data.items.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <span>
                    <ClaimId id={row.id} />{' '}
                    {row.hasPossibleDuplicate && <DuplicateWarning />}
                    {row.personName} · {row.display.nameResolution.text} ·{' '}
                    {money(row.amountCents, row.currency)} ·{' '}
                    {status(row.status)}
                  </span>
                  <Button
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      setSelected(row.id);
                      setToken('');
                      setAttachment('');
                      setReceiptIndex(0);
                      setFile(null);
                    }}
                  >
                    {ct(24)}
                  </Button>
                </div>
              ))
            )}
            {((currentView === 'review' &&
              (focusValue || config.data?.capabilities.pendingPagination)) ||
              (currentView === 'own' &&
                config.data?.capabilities.ownPagination) ||
              (currentView === 'finance' &&
                config.data?.capabilities.financePagination)) &&
              list.data?.nextCursor && (
                <Button
                  variant="outline"
                  disabled={locked || list.isFetching}
                  onClick={() => {
                    setFocusCursor(list.data!.nextCursor);
                    setSelected('');
                  }}
                >
                  {tDynamic('hr.claims.payrollFocusNext')}
                </Button>
              )}
          </section>
          {selected && detail.error && <p role="alert">{ct(29)}</p>}
          {d && (
            <section className="space-y-4 rounded-xl border p-5">
              <h2 className="text-xl font-semibold">
                {d.display.nameResolution.text}
              </h2>
              <p>
                {ct(26)}: {status(d.status)} · {ct(34)}:{' '}
                {money(d.amountCents, d.currency)}
              </p>
              {/* The reviewer's comment (or the claimant's own withdrawal
                  reason) is the only explanation the claimant gets. */}
              {!!d.reason?.trim() &&
                [
                  'approved',
                  'rejected',
                  'withdrawn',
                  'partially_paid',
                  'paid',
                ].includes(d.status) && (
                  <p data-testid="claim-decision-reason">
                    {decisionText(d.status === 'withdrawn' ? 1 : 0)}: {d.reason}
                  </p>
                )}
              <ClaimId id={d.id} />
              {(d.draft.duplicateAcknowledgment || d.hasPossibleDuplicate) && <DuplicateWarning />}
              <p>{d.personName}</p>
              <p>{d.draft.purpose}</p>
              {d.draft.mileage && (
                <p>
                  {mt(8)} · {displayDate(d.draft.mileage.occurredOn)} ·{' '}
                  {new Intl.NumberFormat(getLocale(), {
                    maximumFractionDigits: 3,
                  }).format(d.draft.mileage.meters / 1000)}{' '}
                  km · {d.draft.mileage.route}
                </p>
              )}
              {d.draft.receipts.map((r, i) => (
                <div key={i}>
                  <p>
                    {editText(4)} {i + 1} · {displayDate(r.occurredOn)} ·{' '}
                    {r.receiptNumber && <>{getLocale() === 'zh' ? '收据号' : 'Receipt no.'} {r.receiptNumber} · </>}
                    {r.merchant} · {money(r.originalCents, r.originalCurrency)}
                  </p>
                  <ClaimFxDetails
                    receipt={r}
                    currency={d.currency}
                    locale={getLocale()}
                    formatMoney={money}
                  />
                </div>
              ))}
              {d.attachments
                .filter((a) => a.state === 'active')
                .map((a) => (
                  <div className="flex items-center gap-2" key={a.id}>
                    <span>
                      {a.mimeType} · {a.bytes} B
                    </span>
                    <span className="text-muted-foreground text-sm">
                      {d.draft.receipts.some((receipt) =>
                        receipt.attachmentIds.includes(a.id)
                      )
                        ? d.draft.receipts
                            .flatMap((receipt, index) =>
                              receipt.attachmentIds.includes(a.id)
                                ? [`${editText(4)} ${index + 1}`]
                                : []
                            )
                            .join(' · ')
                        : tDynamic('hr.claims.unlinkedFile')}
                    </span>
                    <Button
                      variant="outline"
                      disabled={locked}
                      onClick={() => void download(a.id)}
                    >
                      {ct(25)}
                    </Button>
                    {d.capabilities.edit && (
                      <Button
                        variant="outline"
                        disabled={locked}
                        onClick={() => {
                          setReceiptIndex(
                            Math.max(
                              0,
                              d.draft.receipts.findIndex((receipt) =>
                                receipt.attachmentIds.includes(a.id)
                              )
                            )
                          );
                          setAttachment(a.id);
                        }}
                      >
                        {ct(32)}
                      </Button>
                    )}
                  </div>
                ))}
              {config.data?.capabilities.pay && currentView === 'finance' && (
                <ClaimExpensePayments
                  key={companyId + ':' + selected}
                  companyId={companyId}
                  userId={userId}
                  claim={d}
                  onChanged={refresh}
                  onLock={setPaymentLocked}
                />
              )}
              {d.capabilities.edit && (
                <>
                  {editingVersion === null && !token && !attachment && (
                    <Button
                      variant="outline"
                      disabled={locked}
                      onClick={() => setEditingVersion(d.version)}
                    >
                      {editText(0)}
                    </Button>
                  )}
                  {editingVersion !== null &&
                    (d.draft.mileage ? (
                      <MileageEditor
                        key={selected}
                        draft={d.draft}
                        disabled={busy || unknown || config.isFetching}
                        cancel={() => setEditingVersion(null)}
                        save={(draft) =>
                          command(
                            'draft.edit',
                            { id: selected, version: editingVersion, draft },
                            () => setEditingVersion(null)
                          )
                        }
                      />
                    ) : (
                      <DraftEditor
                        key={selected}
                        companyId={companyId}
                        requestId={selected}
                        attachments={d.attachments}
                        draft={d.draft}
                        currency={d.currency}
                        disabled={busy || unknown || config.isFetching}
                        cancel={() => setEditingVersion(null)}
                        save={(draft) =>
                          command(
                            'draft.edit',
                            { id: selected, version: editingVersion, draft },
                            () => {
                              setEditingVersion(null);
                              setReceiptIndex(0);
                            }
                          )
                        }
                      />
                    ))}
                  {editingVersion === null && !d.draft.mileage && (
                    <>
                      {duplicates.isError && (
                        <p role="alert">{duplicateCopy(4)}</p>
                      )}
                      {duplicates.data?.hasPossibleDuplicate && (
                        <div
                          className="space-y-2 rounded-lg border p-3"
                          role="status"
                        >
                          <p>{duplicateCopy(0)}</p>
                          {d.draft.duplicateAcknowledgment && (
                            <p>
                              {duplicateCopy(3)}{' '}
                              {d.draft.duplicateAcknowledgment}
                            </p>
                          )}
                          <Field label={duplicateCopy(1)}>
                            <input
                              className={control}
                              value={duplicateExplanation}
                              maxLength={300}
                              disabled={locked}
                              onChange={(e) =>
                                setDuplicateExplanation(e.target.value)
                              }
                            />
                          </Field>
                          <Button
                            variant="outline"
                            disabled={
                              locked || duplicateExplanation.trim().length < 5
                            }
                            onClick={() => {
                              const draft = structuredClone(d.draft);
                              draft.duplicateAcknowledgment =
                                duplicateExplanation.trim();
                              command(
                                'draft.edit',
                                { id: selected, version: d.version, draft },
                                () => setDuplicateExplanation('')
                              );
                            }}
                          >
                            {duplicateCopy(2)}
                          </Button>
                        </div>
                      )}

                      {recoverable.isError && (
                        <div
                          role="alert"
                          className="space-y-2 rounded-lg border p-3"
                        >
                          <p>{recoveryCopy(2)}</p>
                          <Button
                            variant="outline"
                            disabled={locked}
                            onClick={() => void recoverable.refetch()}
                          >
                            {ct(22)}
                          </Button>
                        </div>
                      )}
                      {recoveryReady &&
                        !!recoverable.data.length &&
                        !token &&
                        !attachment && (
                          <div
                            className="space-y-2 rounded-lg border p-3"
                            data-testid="claim-recoverable-uploads"
                          >
                            <p>{recoveryCopy(0)}</p>
                            {recoverable.data.map((item) => (
                              <div
                                key={item.uploadToken}
                                className="flex flex-wrap gap-2"
                              >
                                <Button
                                  variant="outline"
                                  disabled={locked}
                                  onClick={() => setToken(item.uploadToken)}
                                >
                                  {recoveryCopy(1)
                                    .replace('%1$s', item.mimeType)
                                    .replace('%2$d', String(item.bytes))
                                    .replace(
                                      '%3$s',
                                      new Intl.DateTimeFormat(getLocale(), {
                                        dateStyle: 'medium',
                                        timeStyle: 'short',
                                      }).format(new Date(item.createdAt))
                                    )}
                                </Button>
                                <Button
                                  variant="outline"
                                  disabled={locked}
                                  onClick={() => {
                                    if (window.confirm(recoveryCopy(4)))
                                      command('attachment.discardUpload', {
                                        id: selected,
                                        version: d.version,
                                        uploadToken: item.uploadToken,
                                      });
                                  }}
                                >
                                  {recoveryCopy(3)}
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      <Field label={ct(15)}>
                        <input
                          key={selected}
                          type="file"
                          accept="application/pdf,image/png,image/jpeg"
                          disabled={locked || !recoveryAllowsWork}
                          onChange={(e) => setFile(e.target.files?.[0] || null)}
                        />
                      </Field>
                      <Button
                        disabled={locked || !file || !recoveryAllowsWork}
                        onClick={upload}
                      >
                        {ct(16)}
                      </Button>
                      {token && (
                        <div>
                          <p>{ct(33)}</p>
                          <Button disabled={locked} onClick={attach}>
                            {ct(46)}
                          </Button>
                          <Button
                            variant="outline"
                            disabled={locked}
                            onClick={() => setToken('')}
                          >
                            {ct(1)}
                          </Button>
                        </div>
                      )}
                      {attachment && (
                        <div className="space-y-2">
                          {d.draft.receipts.some((receipt) =>
                            receipt.attachmentIds.includes(attachment)
                          ) && (
                            <Button
                              variant="outline"
                              disabled={locked}
                              onClick={() => {
                                if (!window.confirm(unlinkText(1))) return;
                                const draft = unlinkClaimAttachment(
                                  d.draft,
                                  attachment
                                );
                                if (!draft) {
                                  setError('CLAIM_STATE_CHANGED');
                                  return;
                                }
                                command('draft.edit', {
                                  id: selected,
                                  version: d.version,
                                  draft,
                                });
                              }}
                            >
                              {unlinkText(0)}
                            </Button>
                          )}
                          {!d.draft.receipts.some((receipt) =>
                            receipt.attachmentIds.includes(attachment)
                          ) && (
                            <Button
                              variant="outline"
                              disabled={locked}
                              onClick={() => {
                                if (window.confirm(recoveryCopy(4)))
                                  command(
                                    'attachment.remove',
                                    {
                                      id: selected,
                                      version: d.version,
                                      attachmentId: attachment,
                                    },
                                    () => setAttachment('')
                                  );
                              }}
                            >
                              {recoveryCopy(3)}
                            </Button>
                          )}
                          <Field label={editText(5)}>
                            <select
                              className={control}
                              value={receiptIndex}
                              disabled={locked}
                              onChange={(e) =>
                                setReceiptIndex(Number(e.target.value))
                              }
                            >
                              {d.draft.receipts.map((receipt, i) => (
                                <option
                                  key={i}
                                  value={i}
                                  disabled={d.draft.receipts.some(
                                    (other, j) =>
                                      j !== i &&
                                      other.attachmentIds.includes(attachment)
                                  )}
                                >
                                  {editText(4)} {i + 1} · {receipt.receiptNumber && receipt.receiptNumber + " · "}{receipt.merchant} ·{' '}
                                  {displayDate(receipt.occurredOn)}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <Button
                            variant="outline"
                            disabled={locked}
                            onClick={link}
                          >
                            {ct(17)}
                          </Button>
                        </div>
                      )}
                      {d.capabilities.submit && (
                        <Button
                          disabled={
                            locked ||
                            !recoveryAllowsWork ||
                            duplicates.isFetching ||
                            duplicates.isError
                          }
                          onClick={() => {
                            const policy = config.data?.categories.find(
                              (item) => item.category === d.category
                            );
                            if (
                              policy?.definition.receiptRequired &&
                              d.draft.receipts.some(
                                (receipt) => !receipt.attachmentIds.length
                              )
                            ) {
                              setError('RECEIPT_ATTACHMENT_REQUIRED');
                              return;
                            }
                            command('submit', {
                              id: selected,
                              version: d.version,
                            });
                          }}
                        >
                          {ct(18)}
                        </Button>
                      )}
                    </>
                  )}
                </>
              )}
              {d.capabilities.edit &&
                d.draft.mileage &&
                editingVersion === null && (
                  <div className="space-y-2">
                    {recoverable.isError && (
                      <div role="alert">
                        <p>{recoveryCopy(2)}</p>
                        <Button
                          variant="outline"
                          disabled={locked}
                          onClick={() => void recoverable.refetch()}
                        >
                          {ct(22)}
                        </Button>
                      </div>
                    )}
                    {recoveryReady &&
                      recoverable.data.map((item) => (
                        <div key={item.uploadToken}>
                          <span>
                            {item.mimeType} · {item.bytes} B
                          </span>{' '}
                          <Button
                            variant="outline"
                            disabled={locked}
                            onClick={() => {
                              if (window.confirm(recoveryCopy(4)))
                                command('attachment.discardUpload', {
                                  id: selected,
                                  version: d.version,
                                  uploadToken: item.uploadToken,
                                });
                            }}
                          >
                            {recoveryCopy(3)}
                          </Button>
                        </div>
                      ))}
                    {d.attachments
                      .filter((a) => a.state === 'active')
                      .map((a) => (
                        <Button
                          key={a.id}
                          variant="outline"
                          disabled={locked}
                          onClick={() => {
                            if (window.confirm(recoveryCopy(4)))
                              command(
                                'attachment.remove',
                                {
                                  id: selected,
                                  version: d.version,
                                  attachmentId: a.id,
                                },
                                () => setAttachment('')
                              );
                          }}
                        >
                          {recoveryCopy(3)} · {a.mimeType}
                        </Button>
                      ))}
                  </div>
                )}
              {d.capabilities.edit &&
                !d.capabilities.submit &&
                !d.capabilities.refreshPolicy && (
                  <p role="status">{claimError('CLAIM_APPLICANT_CHANGED')}</p>
                )}
              {d.capabilities.discardDraft && editingVersion === null && (
                <div className="space-y-2">
                  <Field label={discardText(1)}>
                    <input
                      className={control}
                      value={reason}
                      maxLength={500}
                      disabled={locked}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </Field>
                  <Button
                    variant="outline"
                    disabled={locked || !reason.trim() || !recoveryAllowsWork}
                    onClick={() => {
                      if (window.confirm(discardText(2)))
                        command('draft.discard', {
                          id: selected,
                          version: d.version,
                          reason,
                        });
                    }}
                  >
                    {discardText(0)}
                  </Button>
                </div>
              )}
              {d.capabilities.refreshPolicy && editingVersion === null && (
                <Button
                  variant="outline"
                  disabled={locked || !recoveryAllowsWork}
                  onClick={() =>
                    command('draft.refresh', {
                      id: selected,
                      version: d.version,
                    })
                  }
                >
                  {mt(9)}
                </Button>
              )}
              {d.capabilities.edit &&
                d.capabilities.submit &&
                d.draft.mileage &&
                editingVersion === null && (
                  <Button
                    disabled={locked || !recoveryAllowsWork}
                    onClick={() =>
                      command('submit', { id: selected, version: d.version })
                    }
                  >
                    {ct(18)}
                  </Button>
                )}
              {d.capabilities.withdraw && (
                <div className="space-y-2">
                  <Field label={decisionText(3)}>
                    <input
                      className={control}
                      value={reason}
                      maxLength={500}
                      disabled={locked}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </Field>
                  <Button
                    variant="outline"
                    // Upload recovery only applies to drafts (its query is off once
                    // submitted), so it must not gate withdrawing a submitted claim.
                    disabled={locked || !reason.trim()}
                    onClick={() => {
                      if (window.confirm(decisionText(4)))
                        command('decide', {
                          id: selected,
                          version: d.version,
                          decision: 'withdraw',
                          reason,
                        });
                    }}
                  >
                    {decisionText(2)}
                  </Button>
                </div>
              )}
              {d.capabilities.review && (
                <div className="space-y-2">
                  {d.draft.duplicateAcknowledgment && (
                    <p>
                      {duplicateCopy(3)} {d.draft.duplicateAcknowledgment}
                    </p>
                  )}
                  <Field label={ct(21)}>
                    <input
                      className={control}
                      value={reason}
                      disabled={locked}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </Field>
                  <div className="flex gap-2">
                    <Button
                      disabled={locked || !reason.trim()}
                      onClick={() =>
                        command('decide', {
                          id: selected,
                          version: d.version,
                          decision: 'approve',
                          reason,
                        })
                      }
                    >
                      {ct(19)}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={locked || !reason.trim()}
                      onClick={() =>
                        command('decide', {
                          id: selected,
                          version: d.version,
                          decision: 'reject',
                          reason,
                        })
                      }
                    >
                      {ct(20)}
                    </Button>
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
export function ClaimsWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const sessionId = userId ? session.data?.session.id : undefined;
  const [locked, setLocked] = useState(false);
  const [companyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const boot = useQuery({
    queryKey: ['claims-companies', userId, sessionId, companyId],
    queryFn: ({ signal }) =>
      apiGet<Boot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
      ),
    enabled: !!userId && !!sessionId,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const selected = boot.data?.company?.id;
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-6xl space-y-6">
        <Link
          href={
            '/hr' +
            (selected ? '?companyId=' + encodeURIComponent(selected) : '')
          }
          onClick={(e) => {
            if (locked) e.preventDefault();
          }}
          aria-disabled={locked}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {ct(1)}
        </Link>
        <header>
          {!locked && <LocaleSelector variant="pill" className="float-right" />}
          <h1 className="flex gap-2 text-3xl font-semibold">
            <ReceiptText />
            {ct(0)}
          </h1>
        </header>
        {session.isPending ? (
          <p>{ct(4)}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(
                localizeHref(
                  '/hr-claims' +
                    (typeof window === 'undefined' ? '' : window.location.search)
                )
              )
            }
            className={buttonVariants()}
          >
            {ct(3)}
          </Link>
        ) : boot.error ? (
          <p role="alert">{ct(29)}</p>
        ) : (
          <>
            <Field label={ct(2)}>
              <select
                className={control}
                value={selected || ''}
                disabled={boot.isFetching || locked}
                onChange={(e) => {
                  setCompanyId(e.target.value);
                  const url = new URL(window.location.href);
                  url.searchParams.set('companyId', e.target.value);
                  for (const key of [
                    'personId',
                    'startMonth',
                    'endMonth',
                    'view',
                  ])
                    url.searchParams.delete(key);
                  window.history.replaceState(window.history.state, '', url);
                }}
              >
                <option value="">{ct(42)}</option>
                {boot.data?.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            {selected && sessionId && (
              <CompanyClaims
                key={userId + ':' + sessionId + ':' + selected}
                companyId={selected}
                userId={userId}
                sessionId={sessionId}
                onLock={setLocked}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}
