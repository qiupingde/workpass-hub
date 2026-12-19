import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { intlLocale } from '@/config/locale';
import { apiGet, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import { Panel } from '../workspace/primitives';
import {
  parseProfilePage,
  profileChanges,
  type ContactField,
  type Cursor,
  type ProfileRow,
} from './data';

const ct = (key: string) => t('profileChange.' + key);
const fieldLabel: Record<ContactField, string> = {
  phone: 'phone',
  homeCountryAddress: 'homeAddress',
  singaporeAddress: 'localAddress',
  emergencyContactName: 'emergencyName',
  emergencyContactRelationship: 'emergencyRelation',
  emergencyContactPhone: 'emergencyPhone',
};
const statusLabel: Record<ProfileRow['status'], string> = {
  pending: 'status.pending',
  approved: 'status.approved',
  rejected: 'status.rejected',
  cancelled: 'profileChange.cancelled',
};
function displayDate(value: number, timezone: string) {
  try {
    return new Intl.DateTimeFormat(intlLocale(getLocale()), {
      timeZone: timezone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return '—';
  }
}
type Decision = 'approve' | 'reject';
type Attempt = {
  id: string;
  version: number;
  decision: Decision;
  reason: string;
  idempotencyKey: string;
  snapshotFingerprint: string;
};

/** The parent mounts this inside the existing HR sidebar and keys by identity. */
export function ProfileChangeReview({
  companyId,
  userId,
  personId,
  timezone,
  onChanged,
  focusId = null,
  onShowAll,
}: {
  companyId: string;
  userId: string;
  personId: string | null;
  timezone: string;
  onChanged: () => void;
  focusId?: string | null;
  onShowAll?: () => void;
}) {
  const qc = useQueryClient();
  const [scope, setScope] = useState<'pending' | 'all'>('pending');
  const [pages, setPages] = useState<Array<Cursor | null>>([null]);
  const [chosen, setChosen] = useState<{
    row: ProfileRow;
    decision: Decision;
  } | null>(null);
  const [reason, setReason] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false),
    attempt = useRef<Attempt | null>(null);
  const cursor = pages[pages.length - 1];
  const query = useQuery({
    queryKey: [
      'profile-change-review',
      userId,
      companyId,
      scope,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      ...(focusId ? [focusId] : []),
    ],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ companyId, scope, limit: '20' });
      if (focusId) params.set('id', focusId);
      if (cursor) {
        params.set('cursorAt', String(cursor.createdAt));
        params.set('cursorId', cursor.id);
      }
      return parseProfilePage(
        await apiGet<unknown>('/api/hr/profile-change?' + params, { signal }),
        companyId,
        focusId
      );
    },
    enabled: !!companyId && !!userId,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const visible = !query.isFetching && !query.error ? query.data : undefined;
  const selectionLive =
    !!chosen &&
    !!visible?.items.some(
      (row) =>
        row.id === chosen.row.id &&
        row.version === chosen.row.version &&
        row.status === 'pending' &&
        row.snapshotFingerprint === chosen.row.snapshotFingerprint
    );
  useEffect(() => {
    if (chosen && visible && !selectionLive) {
      setChosen(null);
      setReason('');
      attempt.current = null;
    }
  }, [chosen, visible, selectionLive]);
  const refresh = async () => {
    const result = await query.refetch();
    if (!result.error) {
      setUncertain(false);
      setChosen(null);
      setReason('');
      attempt.current = null;
    }
  };
  const switchScope = (value: 'pending' | 'all') => {
    setScope(value);
    setPages([null]);
    setChosen(null);
    setReason('');
    setSuccess(false);
    attempt.current = null;
  };
  const decide = async () => {
    if (
      lock.current ||
      !chosen ||
      !selectionLive ||
      !reason.trim() ||
      uncertain ||
      query.isFetching ||
      query.error
    )
      return;
    const values = profileChanges(chosen.row);
    if (chosen.decision === 'approve' && !values) return;
    const item = attempt.current ?? {
      id: chosen.row.id,
      version: chosen.row.version,
      decision: chosen.decision,
      reason: reason.trim(),
      idempotencyKey: crypto.randomUUID(),
      snapshotFingerprint: chosen.row.snapshotFingerprint,
    };
    attempt.current = item;
    lock.current = true;
    setBusy(true);
    setSuccess(false);
    try {
      await apiPost('/api/hr/profile-change', {
        companyId,
        action: 'review',
        data: item,
      });
      setChosen(null);
      setReason('');
      attempt.current = null;
      setSuccess(true);
      await Promise.all([
        query.refetch(),
        qc.invalidateQueries({ queryKey: ['hr-workspace'] }),
      ]);
      onChanged();
    } catch {
      setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <Panel title={ct('title')} description={ct('help')}>
      <div className="space-y-4">
        {focusId && (
          <div className="flex flex-wrap items-center gap-3">
            <p>{ct('focusTitle')}</p>
            <Button
              variant="outline"
              disabled={busy || uncertain || !!chosen}
              onClick={onShowAll}
            >
              {ct('showAll')}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={scope === 'pending' ? 'default' : 'outline'}
            disabled={busy || uncertain || !!chosen}
            onClick={() => switchScope('pending')}
          >
            {ct('pending')}
          </Button>
          <Button
            variant={scope === 'all' ? 'default' : 'outline'}
            disabled={busy || uncertain || !!chosen}
            onClick={() => switchScope('all')}
          >
            {ct('history')}
          </Button>
          <Button
            variant="outline"
            disabled={busy || query.isFetching}
            onClick={() => void refresh()}
          >
            {t('refresh')}
          </Button>
        </div>
        {query.isFetching && <p role="status">{t('loading')}</p>}
        {query.error && (
          <p role="alert" className="text-destructive">
            {ct('loadError')}
          </p>
        )}
        {uncertain && (
          <p role="alert" className="text-destructive">
            {ct('uncertain')}
          </p>
        )}
        {success && <p role="status">{ct('resolved')}</p>}
        {visible && (
          <div className="space-y-3">
            {!visible.items.length && (
              <p className="text-muted-foreground text-sm">
                {ct(focusId ? 'focusUnavailable' : 'empty')}
              </p>
            )}
            {visible.items.map((row) => {
              const changes = profileChanges(row),
                self =
                  row.applicantId === userId ||
                  (!!personId && row.personId === personId),
                reviewable =
                  row.status === 'pending' &&
                  !self &&
                  !uncertain &&
                  !!row.personName;
              return (
                <article
                  key={row.id}
                  className="bg-background space-y-3 rounded-lg border p-4"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">
                        {row.personName || ct('unknownPerson')}
                        {row.personnelCode ? ' · ' + row.personnelCode : ''}
                      </h3>
                      <p className="text-muted-foreground text-xs">
                        {displayDate(row.createdAt, timezone)}
                      </p>
                    </div>
                    <span className="text-sm font-medium">
                      {t(statusLabel[row.status])}
                    </span>
                  </div>
                  <p className="text-sm">
                    <span className="font-medium">{ct('requestReason')}:</span>{' '}
                    {row.reason}
                  </p>
                  {changes ? (
                    <div className="grid gap-3">
                      {changes.map((change) => (
                        <div
                          key={change.field}
                          className="rounded-md border p-3 text-sm"
                        >
                          <div className="font-medium">
                            {ct(fieldLabel[change.field])}
                          </div>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <p className="break-words">
                              <span className="text-muted-foreground">
                                {ct('before')}:{' '}
                              </span>
                              {change.before || '—'}
                            </p>
                            <p className="break-words">
                              <span className="text-muted-foreground">
                                {ct('after')}:{' '}
                              </span>
                              {change.after === ''
                                ? ct('willClear')
                                : change.after}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p role="alert" className="text-destructive text-sm">
                      {ct('invalid')}
                    </p>
                  )}
                  {row.reviewReason && (
                    <p className="text-sm">
                      <span className="font-medium">{ct('reviewReason')}:</span>{' '}
                      {row.reviewReason}
                    </p>
                  )}
                  {row.status === 'pending' && self && (
                    <p className="text-muted-foreground text-sm">
                      {ct('self')}
                    </p>
                  )}
                  {reviewable && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={busy || !!chosen || !changes}
                        onClick={() => {
                          setChosen({ row, decision: 'approve' });
                          setReason('');
                          setSuccess(false);
                          attempt.current = null;
                        }}
                      >
                        {t('approve')}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy || !!chosen}
                        onClick={() => {
                          setChosen({ row, decision: 'reject' });
                          setReason('');
                          setSuccess(false);
                          attempt.current = null;
                        }}
                      >
                        {ct('reject')}
                      </Button>
                    </div>
                  )}
                </article>
              );
            })}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy || uncertain || !!chosen || pages.length === 1}
                onClick={() => setPages([null])}
              >
                {ct('first')}
              </Button>
              <Button
                variant="outline"
                disabled={busy || uncertain || !!chosen || !visible.nextCursor}
                onClick={() =>
                  visible.nextCursor && setPages([...pages, visible.nextCursor])
                }
              >
                {ct('next')}
              </Button>
            </div>
          </div>
        )}
        {chosen && selectionLive && !uncertain && (
          <div className="bg-muted space-y-3 rounded-lg border p-4">
            <h3 className="font-semibold">
              {chosen.decision === 'approve' ? t('approve') : ct('reject')} ·{' '}
              {chosen.row.personName || ct('unknownPerson')}
            </h3>
            <label className="block space-y-1 text-sm">
              <span>{ct('reviewReason')}</span>
              <Input
                value={reason}
                maxLength={500}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  busy || !reason.trim() || query.isFetching || !!query.error
                }
                onClick={() => void decide()}
              >
                {ct('confirm')}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setChosen(null);
                  setReason('');
                  attempt.current = null;
                }}
              >
                {t('cancel')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
