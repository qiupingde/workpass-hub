import { toast } from 'sonner';
import { getLocale } from '@/paraglide/runtime';
import { phoneError, validContactPhone } from '@/lib/hr-contact-phone';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import {
  ContactRecoveryCandidate,
  useContactRecovery,
} from './contact-recovery';
import {
  contactFields,
  parseProfilePage,
  profileChanges,
  type ContactField,
  type Cursor,
  type ProfileRow,
} from './data';

const labels: Record<ContactField, string> = {
  phone: 'phone',
  homeCountryAddress: 'homeAddress',
  singaporeAddress: 'localAddress',
  emergencyContactName: 'emergencyName',
  emergencyContactRelationship: 'emergencyRelation',
  emergencyContactPhone: 'emergencyPhone',
};
const profileSchema = z.object({
  companyId: z.string().min(1),
  personId: z.string().min(1),
  personVersion: z.number().int().positive(),
  phone: z.string(),
  homeCountryAddress: z.string(),
  singaporeAddress: z.string(),
  emergencyContactName: z.string(),
  emergencyContactRelationship: z.string(),
  emergencyContactPhone: z.string(),
});
type Profile = z.infer<typeof profileSchema>;
export function parseEmployeeContactProfile(
  value: unknown,
  companyId: string,
  personId: string
): Profile {
  const current = profileSchema.parse(value);
  if (current.companyId !== companyId || current.personId !== personId)
    throw new Error('Employee identity changed');
  return current;
}
type Command = { action: 'submit' | 'review'; data: Record<string, unknown> };
const ct = (key: string) => t('profileChange.' + key);

/** Employee-facing view; the parent remounts on user or tenant change. */
export function EmployeeContactChange({
  companyId,
  userId,
  personId,
  onLockedChange,
}: {
  companyId: string;
  userId: string;
  personId: string;
  onLockedChange?: (locked: boolean) => void;
}) {
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [draft, setDraft] = useState<Profile | null>(null);
  const initialDraft = useRef<Profile | null>(null);
  const [reason, setReason] = useState('');
  const [cancelRow, setCancelRow] = useState<ProfileRow | null>(null);
  const [pending, setPending] = useState<Command | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [reviewFailed, setReviewFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const recovery = useContactRecovery(true, companyId, userId, personId);
  const [recoveryDenied, setRecoveryDenied] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const companySwitchLocked = !!draft || !!cancelRow || !!pending || busy;
  useEffect(() => {
    onLockedChange?.(companySwitchLocked);
    return () => onLockedChange?.(false);
  }, [companySwitchLocked, onLockedChange]);
  const [done, setDone] = useState(false);
  const lock = useRef(false);
  const profile = useQuery({
    queryKey: ['own-contact-profile', userId, companyId, personId],
    queryFn: async ({ signal }) => {
      return parseEmployeeContactProfile(
        await apiGet<unknown>(
          '/api/hr/profile-change?' +
            new URLSearchParams({ companyId, scope: 'current' }),
          { signal }
        ),
        companyId,
        personId
      );
    },
    retry: false,
    gcTime: 0,
  });
  const fetchPage = async (pageCursor: Cursor | null, signal?: AbortSignal) => {
    const params = new URLSearchParams({
      companyId,
      scope: 'mine',
      limit: '20',
    });
    if (pageCursor) {
      params.set('cursorAt', String(pageCursor.createdAt));
      params.set('cursorId', pageCursor.id);
    }
    const page = parseProfilePage(
      await apiGet<unknown>('/api/hr/profile-change?' + params, { signal }),
      companyId
    );
    if (
      page.items.some(
        (row) => row.personId !== personId || row.applicantId !== userId
      ) ||
      new Set(page.items.map((row) => row.id)).size !== page.items.length ||
      (page.nextCursor &&
        (page.items.at(-1)?.id !== page.nextCursor.id ||
          page.items.at(-1)?.createdAt !== page.nextCursor.createdAt))
    )
      throw new Error('Invalid history');
    return page;
  };
  const history = useQuery({
    queryKey: [
      'own-contact-history',
      userId,
      companyId,
      personId,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
    ],
    queryFn: ({ signal }) => fetchPage(cursor, signal),
    retry: false,
    gcTime: 0,
  });
  const send = async (command: Command) => {
    if (lock.current) return;
    const token = {
      operation:
        command.action === 'submit' ? ('submit' as const) : ('cancel' as const),
      requestKey: String(command.data.idempotencyKey),
    };
    try {
      recovery.remember(token);
    } catch {
      setRecoveryDenied(true);
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(command);
    setReviewed(false);
    setReviewFailed(false);
    setDone(false);
    try {
      const receipt = z
        .object({ id: z.string().min(1).max(100) })
        .strict()
        .parse(
          await apiPost('/api/hr/profile-change', { companyId, ...command })
        );
      if (command.action === 'review' && receipt.id !== command.data.id)
        throw new Error('Mismatched receipt');
      recovery.forget(token);
      setPending(null);
      setDraft(null);
      setCancelRow(null);
      setReason('');
      setDone(true);
      setCursor(null);
      await Promise.all([profile.refetch(), history.refetch()]);
    } catch {
      /* A lost response may have committed: retain the exact command for retry. */
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const refreshForReview = async () => {
    if (lock.current || !pending) return;
    lock.current = true;
    setBusy(true);
    setReviewed(false);
    setReviewFailed(false);
    setCursor(null);
    try {
      const [current] = await Promise.all([
        profile.refetch({ throwOnError: true }),
        qc.fetchQuery({
          queryKey: [
            'own-contact-history',
            userId,
            companyId,
            personId,
            null,
            null,
          ],
          queryFn: ({ signal }) => fetchPage(null, signal),
          staleTime: 0,
        }),
      ]);
      if (!current.data) throw new Error('Profile unavailable');
      setReviewed(true);
    } catch {
      setReviewFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const submit = () => {
    if (
      !draft ||
      !profile.data ||
      !reason.trim() ||
      reason.trim().length > 500 ||
      pending ||
      !recovery.ready ||
      recoveryDenied ||
      recovery.tokens.length > 0 ||
      profile.isFetching ||
      history.isFetching ||
      history.error ||
      profile.error
    )
      return;
    const changes: Partial<Record<ContactField, string>> = {};
    for (const field of contactFields) {
      const value = draft[field].trim();
      if ((field === 'phone' || field === 'emergencyContactPhone') && value !== profile.data[field] && !validContactPhone(value)) {
        toast.error(getLocale() === 'zh' ? '电话号码至少需 6 位数字，最多 30 个字符，仅可使用数字、空格和 + - ( ) .' : phoneError);
        return;
      }
      if (
        value.length >
        (field === 'phone' || field === 'emergencyContactPhone' ? 40 : 250)
      )
        return;
      if (value !== profile.data[field]) changes[field] = value;
    }
    if (!Object.keys(changes).length) return;
    void send({
      action: 'submit',
      data: {
        personVersion: draft.personVersion,
        expectedPersonId: draft.personId,
        changes,
        reason: reason.trim(),
        idempotencyKey: crypto.randomUUID(),
      },
    });
  };
  const cancel = () => {
    if (
      !cancelRow ||
      cancelRow.status !== 'pending' ||
      !reason.trim() ||
      reason.trim().length > 500 ||
      pending ||
      !recovery.ready ||
      recoveryDenied ||
      recovery.tokens.length > 0 ||
      history.isFetching ||
      history.error
    )
      return;
    void send({
      action: 'review',
      data: {
        id: cancelRow.id,
        version: cancelRow.version,
        decision: 'cancel',
        reason: reason.trim(),
        idempotencyKey: crypto.randomUUID(),
      },
    });
  };
  const blocked =
    busy ||
    !!pending ||
    !recovery.ready ||
    recoveryDenied ||
    recovery.tokens.length > 0;
  if (accessDenied) return <p role="alert">{ct('loadError')}</p>;
  return (
    <section
      className="bg-card space-y-4 rounded-2xl border p-5 md:p-7"
      aria-label={ct('employeeTitle')}
    >
      <h2 className="text-xl font-semibold">{ct('employeeTitle')}</h2>
      <p className="text-muted-foreground text-sm">{ct('employeeHelp')}</p>
      {recoveryDenied && <p role="alert">{ct('loadError')}</p>}
      <ContactRecoveryCandidate
        companyId={companyId}
        controller={recovery}
        disabled={busy || !!pending}
        onAccessDenied={() => setAccessDenied(true)}
      />
      {(profile.isFetching || history.isFetching) && (
        <p role="status">{t('loading')}</p>
      )}
      {(profile.error || history.error) && (
        <div role="alert">
          <p>{ct('loadError')}</p>
          <Button
            variant="outline"
            disabled={blocked}
            onClick={() => {
              void profile.refetch();
              void history.refetch();
            }}
          >
            {t('retry')}
          </Button>
        </div>
      )}
      {pending && (
        <div role="alert" className="space-y-2">
          <p>{ct('employeeUncertain')}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void send(pending)}>
              {t('retry')}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void refreshForReview()}
            >
              {ct('employeeReviewLatest')}
            </Button>
            <Button
              variant="outline"
              disabled={
                busy ||
                !reviewed ||
                !!profile.error ||
                !!history.error ||
                profile.isFetching ||
                history.isFetching
              }
              onClick={() => setConfirmDiscard(true)}
            >
              {ct('employeeStopRetry')}
            </Button>
          </div>
          {reviewFailed && <p>{ct('loadError')}</p>}
          {reviewed && profile.data && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p>{ct('employeeReviewHelp')}</p>
              <h3 className="font-semibold">{ct('employeeCurrentDetails')}</h3>
              {contactFields.map((field) => (
                <p key={field} className="break-words">
                  {ct(labels[field])}: {profile.data![field] || '—'}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
      <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{ct('employeeStopRetry')}</DialogTitle>
            <DialogDescription>{ct('employeeStopWarning')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDiscard(false)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={
                busy ||
                !pending ||
                !reviewed ||
                !!profile.error ||
                !!history.error ||
                profile.isFetching ||
                history.isFetching
              }
              onClick={() => {
                if (
                  busy ||
                  !pending ||
                  !reviewed ||
                  profile.error ||
                  history.error ||
                  profile.isFetching ||
                  history.isFetching
                )
                  return;
                setPending(null);
                setDraft(null);
                setCancelRow(null);
                setReason('');
                setReviewed(false);
                setConfirmDiscard(false);
              }}
            >
              {ct('employeeStopRetry')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {done && <p role="status">{ct('employeeDone')}</p>}
      {profile.data &&
        !profile.error &&
        !profile.isFetching &&
        !draft &&
        !cancelRow && (
          <Button
            disabled={
              blocked ||
              !!history.error ||
              history.isFetching ||
              !!cursor ||
              !history.data ||
              history.data.items.some((row) => row.status === 'pending')
            }
            onClick={() => {
              setCursor(null);
              initialDraft.current = { ...profile.data };
              setDraft({ ...profile.data });
              setReason('');
              setDone(false);
            }}
          >
            {ct('employeeEdit')}
          </Button>
        )}
      {draft && !profile.error && (
        <div className="grid gap-4">
          <p>{ct('employeeFieldsHelp')}</p>
          {contactFields.map((field) => (
            <label key={field} className="grid gap-1 text-sm">
              <span>{ct(labels[field])}</span>
              <Input
                value={draft[field]}
                maxLength={
                  field === 'phone' || field === 'emergencyContactPhone'
                    ? 40
                    : 250
                }
                disabled={blocked}
                onChange={(event) =>
                  setDraft({ ...draft, [field]: event.target.value })
                }
              />
            </label>
          ))}
          <label className="grid gap-1 text-sm">
            {t('field.reason')}
            <Input
              value={reason}
              maxLength={500}
              disabled={blocked}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <Button
              disabled={
                blocked ||
                !reason.trim() ||
                !profile.data ||
                !contactFields.some((f) => draft[f].trim() !== profile.data![f])
              }
              onClick={submit}
            >
              {t('submit')}
            </Button>
            <Button
              variant="outline"
              disabled={blocked}
              onClick={() => {
                const changed =
                  !!reason ||
                  contactFields.some(
                    (field) => draft[field] !== initialDraft.current?.[field]
                  );
                if (
                  changed &&
                  !window.confirm(t('timeBatch.discardEdits') + '?')
                )
                  return;
                initialDraft.current = null;
                setDraft(null);
                setReason('');
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        </div>
      )}
      {history.data && !history.error && !history.isFetching && (
        <div className="space-y-3">
          <h3 className="font-semibold">{ct('history')}</h3>
          {history.data.items.length === 0 && <p>{ct('empty')}</p>}
          {history.data.items.map((row) => (
            <article
              key={row.id}
              className="space-y-2 rounded-md border p-3 text-sm"
            >
              <p className="font-medium">
                {t(
                  row.status === 'cancelled'
                    ? 'profileChange.cancelled'
                    : 'status.' + row.status
                )}
              </p>
              <p>
                {ct('requestReason')}: {row.reason}
              </p>
              {profileChanges(row)?.map((change) => (
                <p key={change.field} className="break-words">
                  {ct(labels[change.field])}: {change.before || '—'} →{' '}
                  {change.after || ct('willClear')}
                </p>
              )) ?? <p role="alert">{ct('invalid')}</p>}
              {row.reviewReason && (
                <p>
                  {ct('reviewReason')}: {row.reviewReason}
                </p>
              )}
              {row.status === 'pending' && !draft && !cancelRow && (
                <Button
                  variant="outline"
                  disabled={blocked}
                  onClick={() => {
                    setCancelRow(row);
                    setReason('');
                    setDone(false);
                  }}
                >
                  {ct('employeeWithdraw')}
                </Button>
              )}
            </article>
          ))}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={
                busy ||
                (!!pending ? !reviewed : !!draft || !!cancelRow) ||
                !cursor
              }
              onClick={() => setCursor(null)}
            >
              {ct('first')}
            </Button>
            <Button
              variant="outline"
              disabled={
                busy ||
                (!!pending ? !reviewed : !!draft || !!cancelRow) ||
                !history.data.nextCursor
              }
              onClick={() => setCursor(history.data!.nextCursor)}
            >
              {ct('next')}
            </Button>
          </div>
        </div>
      )}
      {cancelRow && (
        <div className="space-y-2">
          <label className="grid gap-1 text-sm">
            {t('field.reason')}
            <Input
              value={reason}
              maxLength={500}
              disabled={blocked}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <Button disabled={blocked || !reason.trim()} onClick={cancel}>
              {ct('employeeWithdraw')}
            </Button>
            <Button
              variant="outline"
              disabled={blocked}
              onClick={() => {
                if (
                  reason &&
                  !window.confirm(t('timeBatch.discardEdits') + '?')
                )
                  return;
                setCancelRow(null);
                setReason('');
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
