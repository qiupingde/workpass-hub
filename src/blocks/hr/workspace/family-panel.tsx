import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { intlLocale } from '@/config/locale';
import { apiGet, apiPost } from '@/lib/api-client';
import { displayDateString } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { FamilyCorrectionReviewCandidate } from './family-correction-review-candidate';
import { t } from './helpers';
import { Panel } from './primitives';

const policySchema = z
  .object({
    enabled: z.boolean(),
    version: z.number().int().nonnegative(),
    canConfigure: z.boolean(),
  })
  .strict();
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + 'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  });
const itemSchema = z
  .object({
    id: z.string().min(1).max(100),
    personId: z.string().min(1).max(100),
    version: z.number().int().positive(),
    name: z.string().min(1).max(120),
    relation: z.enum(['spouse', 'child', 'parent', 'other']),
    birthDate: dateSchema.nullable(),
  })
  .strict();
const pageSchema = z
  .object({
    items: z.array(itemSchema).max(25),
    nextCursor: z
      .object({
        createdAt: z.number().int().nonnegative(),
        id: z.string().min(1),
      })
      .strict()
      .nullable(),
  })
  .strict();
type Item = z.infer<typeof itemSchema>;
type Cursor = { createdAt: number; id: string };
type Pending = {
  action: 'member.save' | 'member.archive' | 'member.restore';
  data: Record<string, unknown>;
};

/** This component is keyed by the caller's identity, company and selected person. */
export function FamilyPanel({
  companyId,
  userId,
  personId,
  canWrite,
}: {
  companyId: string;
  userId: string;
  personId: string;
  canWrite: boolean;
}) {
  const qc = useQueryClient();
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<Item | null | undefined>(undefined);
  const [name, setName] = useState(''),
    [relation, setRelation] = useState('child'),
    [birthDate, setBirthDate] = useState('');
  const [confirm, setConfirm] = useState<Item | null>(null),
    [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [verified, setVerified] = useState(false);
  const live = useRef(true),
    lock = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const cursor = cursors[cursors.length - 1];
  const identity = [userId, companyId, personId] as const;
  const policy = useQuery({
    queryKey: ['family-policy', ...identity],
    queryFn: async ({ signal }) =>
      policySchema.parse(
        await apiGet(
          '/api/hr/family?' +
            new URLSearchParams({ companyId, view: 'policy' }),
          { signal }
        )
      ),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const list = useQuery({
    queryKey: [
      'family-list',
      ...identity,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      archived ? 'archived' : 'active',
    ],
    queryFn: async ({ signal }) => {
      const q = new URLSearchParams({
        companyId,
        view: 'list',
        personId,
        limit: '25',
        status: archived ? 'archived' : 'active',
      });
      if (cursor) {
        q.set('cursorAt', String(cursor.createdAt));
        q.set('cursorId', cursor.id);
      }
      const page = pageSchema.parse(
        await apiGet('/api/hr/family?' + q, { signal })
      );
      if (
        page.items.some((row) => row.personId !== personId) ||
        new Set(page.items.map((row) => row.id)).size !== page.items.length
      )
        throw new Error('Invalid family page');
      return page;
    },
    enabled: policy.data?.enabled === true && (!archived || canWrite),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (policy.isSuccess && !policy.data.enabled)
      qc.removeQueries({
        queryKey: ['family-list', userId, companyId, personId],
      });
  }, [policy.isSuccess, policy.data?.enabled, qc, userId, companyId, personId]);
  useEffect(() => {
    if (!canWrite && archived) {
      qc.removeQueries({
        queryKey: ['family-list', userId, companyId, personId],
      });
      setArchived(false);
      setCursors([null]);
    }
  }, [archived, canWrite, qc, userId, companyId, personId]);
  const refresh = async () => {
    const result = await list.refetch();
    if (live.current && !result.isError) setVerified(true);
  };
  const send = async (op: Pending) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setVerified(false);
    setPending(op);
    try {
      await apiPost('/api/hr/family', {
        companyId,
        action: op.action,
        data: op.data,
      });
      if (!live.current) return;
      setPending(null);
      setEdit(undefined);
      setConfirm(null);
      await list.refetch();
    } catch {
      if (live.current) setFailed(true);
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  };
  const configure = async () => {
    if (!policy.data || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await apiPost('/api/hr/family', {
        companyId,
        action: 'policy.save',
        data: { enabled: !policy.data.enabled, version: policy.data.version },
      });
      if (live.current) {
        setCursors([null]);
        setEdit(undefined);
        setConfirm(null);
        await policy.refetch();
      }
    } catch {
      if (live.current) {
        setFailed(true);
        await policy.refetch();
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  };
  const begin = (row: Item | null) => {
    setEdit(row);
    setName(row?.name ?? '');
    setRelation(row?.relation ?? 'child');
    setBirthDate(row?.birthDate ?? '');
  };
  const save = () => {
    if (!name.trim() || busy || pending) return;
    send({
      action: 'member.save',
      data: {
        personId,
        name: name.trim(),
        relation,
        birthDate: birthDate || null,
        ...(edit ? { id: edit.id, version: edit.version } : {}),
        idempotencyKey: crypto.randomUUID(),
      },
    });
  };
  return (
    <Panel
      title={t('family.title')}
      description={t('family.description')}
      action={
        !policy.isError && policy.data?.canConfigure && canWrite ? (
          <Button
            variant="outline"
            onClick={configure}
            disabled={busy || !!pending || edit !== undefined || !!confirm}
          >
            {t(policy.data.enabled ? 'family.disable' : 'family.enable')}
          </Button>
        ) : undefined
      }
    >
      {policy.isLoading && <p>{t('loading')}</p>}
      {policy.isError && <p role="alert">{t('family.error')}</p>}
      {policy.data && !policy.data.enabled && <p>{t('family.disabled')}</p>}
      {policy.data?.enabled && !policy.isError && (
        <div className="space-y-4">
          {canWrite &&
            import.meta.env?.DEV &&
            import.meta.env?.VITE_HR_FAMILY_CORRECTION_TEST === '1' && (
              <FamilyCorrectionReviewCandidate
                companyId={companyId}
                userId={userId}
                onDecided={(affectedPersonId) => {
                  void qc.invalidateQueries({
                    queryKey: [
                      'family-list',
                      userId,
                      companyId,
                      affectedPersonId,
                    ],
                  });
                }}
              />
            )}
          {canWrite && (
            <Button
              variant="outline"
              disabled={busy || !!pending || edit !== undefined || !!confirm}
              onClick={() => {
                setArchived(!archived);
                setCursors([null]);
                setVerified(false);
              }}
            >
              {t(archived ? 'family.showActive' : 'family.showArchived')}
            </Button>
          )}
          {pending && (
            <div role="alert" className="space-y-2 rounded-lg border p-3">
              <p>{t('family.uncertain')}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => send(pending)} disabled={busy}>
                  {t('family.retry')}
                </Button>
                <Button variant="outline" onClick={refresh} disabled={busy}>
                  {t('family.refreshVerify')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setPending(null);
                    setVerified(false);
                  }}
                  disabled={busy || !verified}
                >
                  {t('family.discard')}
                </Button>
              </div>
            </div>
          )}
          {list.isError && <p role="alert">{t('family.error')}</p>}
          {failed && !pending && <p role="alert">{t('family.uncertain')}</p>}
          {list.isFetching && <p>{t('loading')}</p>}
          {(!archived || canWrite) &&
            !list.isError &&
            !list.isFetching &&
            list.data?.items.length === 0 && (
              <p>{t(archived ? 'family.archivedEmpty' : 'family.empty')}</p>
            )}
          {(!archived || canWrite) &&
            !list.isError &&
            !list.isFetching &&
            list.data?.items.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap justify-between gap-3 rounded-lg border p-4"
              >
                <div>
                  <p className="font-medium">{row.name}</p>
                  <p className="text-muted-foreground text-sm">
                    {t('family.' + row.relation)}
                    {row.birthDate
                      ? ' · ' +
                        displayDateString(
                          new Date(row.birthDate + 'T00:00:00Z'),
                          intlLocale(getLocale()),
                          {
                            timeZone: 'UTC',
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          }
                        )
                      : ''}
                  </p>
                </div>
                {canWrite && (
                  <div className="flex gap-2">
                    {!archived && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => begin(row)}
                        disabled={
                          busy || !!pending || edit !== undefined || !!confirm
                        }
                      >
                        {t('family.edit')}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirm(row)}
                      disabled={
                        busy || !!pending || edit !== undefined || !!confirm
                      }
                    >
                      {t(archived ? 'family.restore' : 'family.archive')}
                    </Button>
                  </div>
                )}
                {confirm?.id === row.id && (
                  <div className="w-full">
                    <p className="text-sm">
                      {t(
                        archived
                          ? 'family.restoreWarning'
                          : 'family.archiveWarning'
                      )}
                    </p>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        send({
                          action: archived
                            ? 'member.restore'
                            : 'member.archive',
                          data: {
                            personId,
                            id: row.id,
                            version: row.version,
                            idempotencyKey: crypto.randomUUID(),
                          },
                        })
                      }
                      disabled={busy || !!pending}
                    >
                      {t(
                        archived
                          ? 'family.confirmRestore'
                          : 'family.confirmArchive'
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirm(null)}
                      disabled={busy}
                    >
                      {t('cancel')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          <div className="flex flex-wrap gap-2">
            {cursors.length > 1 && (
              <Button
                variant="outline"
                disabled={busy || !!pending || edit !== undefined || !!confirm}
                onClick={() => {
                  setCursors(cursors.slice(0, -1));
                  setVerified(false);
                }}
              >
                {t('family.previous')}
              </Button>
            )}
            {(!archived || canWrite) &&
              !list.isError &&
              !list.isFetching &&
              list.data?.nextCursor && (
                <Button
                  variant="outline"
                  disabled={
                    busy || !!pending || edit !== undefined || !!confirm
                  }
                  onClick={() => {
                    setCursors([...cursors, list.data!.nextCursor!]);
                    setVerified(false);
                  }}
                >
                  {t('family.next')}
                </Button>
              )}
            {canWrite && !archived && (
              <Button
                onClick={() => begin(null)}
                disabled={busy || !!pending || edit !== undefined || !!confirm}
              >
                {t('family.add')}
              </Button>
            )}
          </div>
          {edit !== undefined && (
            <div className="space-y-3 rounded-lg border p-4">
              <h3 className="font-semibold">
                {t(edit ? 'family.edit' : 'family.add')}
              </h3>
              <label className="block text-sm">
                {t('family.name')}
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  disabled={busy || !!pending}
                />
              </label>
              <label className="block text-sm">
                {t('family.relationship')}
                <select
                  className="border-input bg-background mt-1 h-10 w-full rounded-md border px-3"
                  value={relation}
                  onChange={(e) => setRelation(e.target.value)}
                  disabled={busy || !!pending}
                >
                  {['spouse', 'child', 'parent', 'other'].map((v) => (
                    <option key={v} value={v}>
                      {t('family.' + v)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                {t('family.birthDate')}
                <Input
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  disabled={busy || !!pending}
                />
              </label>
              <Button
                onClick={save}
                disabled={busy || !!pending || !name.trim()}
              >
                {t('family.save')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setEdit(undefined)}
                disabled={busy || !!pending}
              >
                {t('cancel')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
