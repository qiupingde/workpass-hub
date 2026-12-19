import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { intlLocale } from '@/config/locale';
import { apiGet } from '@/lib/api-client';
import { displayDateString } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import { FamilyCorrectionCandidate } from './family-correction-candidate';
import { FamilyCorrectionHistoryCandidate } from './family-correction-history-candidate';
import { familyRecoveryNotice } from './family-navigation-guard';
import {
  FamilyRecoveryCandidate,
  useFamilyRecovery,
} from './family-recovery-candidate';

const cursorSchema = z
  .object({
    createdAt: z.number().int().nonnegative().safe(),
    id: z.string().min(1).max(100),
  })
  .strict();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const date = new Date(v + 'T00:00:00Z');
    return (
      Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v
    );
  });
const pageSchema = z
  .object({
    companyId: z.string().min(1),
    personId: z.string().min(1),
    enabled: z.boolean(),
    items: z
      .array(
        z
          .object({
            id: z.string().min(1).max(100),
            personId: z.string().min(1),
            version: z.number().int().positive(),
            name: z.string().min(1).max(120),
            relation: z.enum(['spouse', 'child', 'parent', 'other']),
            birthDate: day.nullable(),
            createdAt: z.number().int().nonnegative().safe(),
          })
          .strict()
      )
      .max(25),
    nextCursor: cursorSchema.nullable(),
  })
  .strict();
type Cursor = z.infer<typeof cursorSchema>;
export function parseOwnFamily(
  value: unknown,
  companyId: string,
  personId: string
) {
  const page = pageSchema.parse(value);
  if (
    page.companyId !== companyId ||
    page.personId !== personId ||
    (!page.enabled && (page.items.length || page.nextCursor)) ||
    page.items.some((item) => item.personId !== personId) ||
    new Set(page.items.map((item) => item.id)).size !== page.items.length ||
    (page.nextCursor &&
      (page.items.at(-1)?.id !== page.nextCursor.id ||
        page.items.at(-1)?.createdAt !== page.nextCursor.createdAt))
  )
    throw new Error('Invalid family response');
  return page;
}

/** A collapsed panel avoids fetching family information until the employee asks. */
export function EmployeeFamilyPanel({
  companyId,
  userId,
  personId,
  sessionId,
  onDraftLockChange,
}: {
  companyId: string;
  userId: string;
  personId: string;
  sessionId: string;
  onDraftLockChange?: (locked: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [correctionLocked, setCorrectionLocked] = useState<string | null>(null);
  const [correctionGenerations, setCorrectionGenerations] = useState<
    Record<string, number>
  >({});
  const [accessDenied, setAccessDenied] = useState(false);
  const candidateEnabled = !!(
    import.meta.env?.DEV &&
    import.meta.env?.VITE_HR_FAMILY_CORRECTION_TEST === '1'
  );
  const recovery = useFamilyRecovery(
    candidateEnabled,
    companyId,
    userId,
    personId
  );
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  useEffect(() => {
    onDraftLockChange?.(!!correctionLocked);
    return () => onDraftLockChange?.(false);
  }, [correctionLocked, onDraftLockChange]);
  const cursor = cursors.at(-1) ?? null;
  const query = useQuery({
    queryKey: [
      'own-family',
      userId,
      sessionId,
      companyId,
      personId,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
    ],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        companyId,
        view: 'mine',
        limit: '25',
      });
      if (cursor) {
        params.set('cursorAt', String(cursor.createdAt));
        params.set('cursorId', cursor.id);
      }
      return parseOwnFamily(
        await apiGet('/api/hr/family?' + params, { signal }),
        companyId,
        personId
      );
    },
    enabled: open && !!sessionId && !accessDenied,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: !correctionLocked,
  });
  useEffect(() => {
    if (!correctionLocked) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [correctionLocked]);
  return (
    <section
      className="space-y-3 rounded-xl border p-4"
      aria-label={t('family.title')}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t('family.title')}</h2>
        <Button
          variant="outline"
          disabled={!!correctionLocked}
          onClick={() => {
            setOpen(!open);
            setCursors([null]);
          }}
        >
          {t(open ? 'family.selfHide' : 'family.selfShow')}
        </Button>
      </div>
      {open && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">
            {t('family.selfIntro')}
          </p>
          {accessDenied && <p role="alert">{t('family.error')}</p>}
          {!accessDenied && query.isFetching && (
            <p role="status">{t('loading')}</p>
          )}
          {!accessDenied && !query.isFetching && query.isError && (
            <div role="alert">
              <p>{t('family.error')}</p>
              <Button variant="outline" onClick={() => void query.refetch()}>
                {t('family.retry')}
              </Button>
            </div>
          )}
          {!accessDenied &&
            !query.isFetching &&
            !query.isError &&
            query.data && (
              <>
                {query.data.enabled && candidateEnabled && (
                  <p className="text-muted-foreground text-sm">
                    {familyRecoveryNotice(getLocale())}
                  </p>
                )}
                {query.data.enabled && candidateEnabled && (
                  <FamilyRecoveryCandidate
                    companyId={companyId}
                    controller={recovery}
                    disabled={!!correctionLocked}
                    onAccessDenied={() => setAccessDenied(true)}
                  />
                )}
                {!query.data.enabled ? (
                  <p>{t('family.disabled')}</p>
                ) : query.data.items.length === 0 ? (
                  <p>{t('family.empty')}</p>
                ) : (
                  <ul className="space-y-2">
                    {query.data.items.map((item) => (
                      <li key={item.id} className="rounded-lg border p-3">
                        <p className="font-medium">{item.name}</p>
                        <p>{t('family.' + item.relation)}</p>
                        {item.birthDate && (
                          <p>
                            {t('family.selfBirthDate')}:{' '}
                            {displayDateString(
                              new Date(item.birthDate + 'T00:00:00Z'),
                              intlLocale(getLocale()),
                              { timeZone: 'UTC', dateStyle: 'medium' }
                            )}
                          </p>
                        )}
                        {candidateEnabled && (
                          <FamilyCorrectionCandidate
                            key={`${item.id}:${correctionGenerations[item.id] ?? 0}`}
                            companyId={companyId}
                            item={item}
                            onAccessDenied={() => setAccessDenied(true)}
                            recovery={recovery}
                            disabled={
                              (!!correctionLocked &&
                                correctionLocked !== item.id) ||
                              !recovery.ready ||
                              (!!recovery.tokens.length && !correctionLocked)
                            }
                            onLockedChange={(locked) =>
                              setCorrectionLocked(locked ? item.id : null)
                            }
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {(cursors.length > 1 || query.data.nextCursor) && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      disabled={!!correctionLocked || cursors.length === 1}
                      onClick={() => setCursors((old) => old.slice(0, -1))}
                    >
                      {t('family.previous')}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!!correctionLocked || !query.data.nextCursor}
                      onClick={() => {
                        const next = query.data?.nextCursor;
                        if (next) setCursors((old) => [...old, next]);
                      }}
                    >
                      {t('family.next')}
                    </Button>
                  </div>
                )}
                {query.data.enabled && candidateEnabled && (
                  <FamilyCorrectionHistoryCandidate
                    companyId={companyId}
                    personId={personId}
                    disabled={
                      !!correctionLocked && correctionLocked !== 'history'
                    }
                    writeDisabled={
                      !recovery.ready ||
                      (!!recovery.tokens.length && !correctionLocked)
                    }
                    recovery={recovery}
                    onLockedChange={(locked) =>
                      setCorrectionLocked(locked ? 'history' : null)
                    }
                    onAccessDenied={() => setAccessDenied(true)}
                    onWithdrawn={(memberId) =>
                      setCorrectionGenerations((generations) => ({
                        ...generations,
                        [memberId]: (generations[memberId] ?? 0) + 1,
                      }))
                    }
                  />
                )}
              </>
            )}
        </div>
      )}
    </section>
  );
}
