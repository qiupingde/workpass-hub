import { useEffect, useState } from 'react';

import { tDynamic } from '@/core/i18n/dynamic';
import { apiUpload } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  buildIpaReview,
  ipaCandidate,
  ipaIdentityConflicts,
  ipaReviewFields,
  ipaReviewIsCurrent,
  makeIpaReviewProgress,
  type IpaSource,
} from './dual-ipa';
import {
  currencyLabels,
  fieldLabel,
  t,
  type Draft,
  type IpaReview,
  type Preview,
} from './shared';

export function DualIpaReview({
  draft,
  companyId,
  values,
  review,
  setReview,
  setDraft,
  setSourceKind,
  setSavedAt,
  save,
  setField,
  setDirty,
  setSaving,
  setError,
  busy,
}: {
  draft: Draft;
  companyId: string;
  values: Record<string, string>;
  review?: IpaReview;
  setReview: (r: IpaReview | undefined) => void;
  setDraft: (d: Draft) => void;
  setSourceKind: (kind: string) => void;
  setSavedAt: (v: number) => void;
  save: () => Promise<Draft>;
  setField: (key: string, value: string) => void;
  setDirty: (v: boolean) => void;
  setSaving: (v: boolean) => void;
  setError: (v: string) => void;
  busy: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [samePerson, setSamePerson] = useState(review?.samePerson ?? false);
  const [conflictConfirmed, setConflictConfirmed] = useState(
    review?.identityConflictConfirmed ?? false
  );
  const [conflictReason, setConflictReason] = useState(
    review?.identityConflictReason ?? ''
  );
  const [choices, setChoices] = useState<Partial<Record<string, IpaSource>>>(
    review?.choices ?? {}
  );
  const [candidates, setCandidates] = useState<{
    primary?: Preview;
    secondary?: Preview;
  }>({});
  const [loading, setLoading] = useState(false);
  const primaryId = draft.sourceFileId,
    secondaryId = draft.secondarySourceFileId;
  useEffect(() => {
    if (!primaryId || !secondaryId) {
      setCandidates({});
      return;
    }
    let active = true;
    setLoading(true);
    setCandidates({});
    const load = (slot: string) => {
      const data = new FormData();
      data.set('companyId', companyId);
      data.set('draftId', draft.id);
      data.set('slot', slot);
      return apiUpload<Preview>('/api/hr/ipa/preview', data);
    };
    Promise.all([load('primary'), load('secondary')])
      .then(([primary, secondary]) => {
        if (active) setCandidates({ primary, secondary });
      })
      .catch(() => {
        if (active) setError(t('dualPreviewFailed'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId, draft.id, primaryId, secondaryId]);
  const upload = async (slot: 'primary' | 'secondary', manualKind?: string) => {
    if (!manualKind && !file) return;
    setSaving(true);
    setError('');
    try {
      const current = await save();
      const payload = new FormData();
      payload.set('companyId', companyId);
      payload.set('draftId', current.id);
      payload.set('version', String(current.version));
      payload.set('slot', slot);
      if (manualKind) payload.set('manualKind', manualKind);
      else {
        payload.set('kind', 'ipa_unknown');
        payload.set('file', file!);
      }
      const result = await apiUpload<{ draft: Draft }>(
        '/api/hr/onboarding-file',
        payload
      );
      setDraft(result.draft);
      setSavedAt(result.draft.updatedAt);
      if (slot === 'primary' && result.draft.sourceFile?.kind)
        setSourceKind(result.draft.sourceFile.kind);
      setReview(undefined);
      setSamePerson(false);
      setConflictConfirmed(false);
      setConflictReason('');
      setChoices({});
      setFile(null);
      for (const key of [
        'identityConfirmed',
        'applicationConfirmed',
        'checklistConfirmed',
      ])
        setField(key, '');
      setDirty(false);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const conflict = ipaIdentityConflicts(
    candidates.primary?.fields ?? {},
    candidates.secondary?.fields ?? {}
  );
  const current =
    ipaReviewIsCurrent(review, primaryId, secondaryId, values) &&
    (!conflict ||
      (!!review?.identityConflictConfirmed &&
        !!review.identityConflictReason?.trim()));
  const saveProgress = (
    change: Partial<{
      samePerson: boolean;
      choices: Partial<Record<string, IpaSource>>;
      values: Record<string, string>;
      identityConflictConfirmed: boolean;
      identityConflictReason: string;
    }>
  ) => {
    if (!primaryId || !secondaryId) {
      setReview(undefined);
      return;
    }
    setReview(
      makeIpaReviewProgress({
        primaryId,
        secondaryId,
        samePerson,
        choices,
        values,
        identityConflictConfirmed: conflictConfirmed,
        identityConflictReason: conflictReason,
        ...change,
      })
    );
  };
  const choose = (
    field: (typeof ipaReviewFields)[number],
    source: IpaSource
  ) => {
    let nextValues = values;
    if (source !== 'manual') {
      const value = ipaCandidate(field, candidates[source]?.fields ?? {});
      if (value === null) return;
      nextValues = { ...values, [field]: value };
      setField(field, value);
      setField(
        field.endsWith('Cents') ||
          [
            'weeklyHours',
            'workingDays',
            'industry',
            'sbReference',
            'housingProvided',
            'cpfNumber',
          ].includes(field)
          ? 'applicationConfirmed'
          : 'identityConfirmed',
        ''
      );
    }
    setChoices({ ...choices, [field]: source });
    const identityField = ['fullName', 'passportNumber', 'fin'].includes(field);
    saveProgress({
      choices: { ...choices, [field]: source },
      values: nextValues,
      ...(identityField
        ? { identityConflictConfirmed: false, identityConflictReason: '' }
        : {}),
    });
    if (identityField) {
      setConflictConfirmed(false);
      setConflictReason('');
    }
    setDirty(true);
  };
  const confirm = () => {
    const outcome = buildIpaReview({
      primaryId,
      secondaryId,
      samePerson,
      choices,
      values,
      primary: candidates.primary?.fields ?? {},
      secondary: candidates.secondary?.fields ?? {},
      identityConflictConfirmed: conflictConfirmed,
      identityConflictReason: conflictReason,
    });
    if ('error' in outcome) {
      setError(t(outcome.error));
      return;
    }
    setReview(outcome.review);
    setError('');
    setDirty(true);
  };
  if (!primaryId) return null;
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h3 className="font-semibold">{t('dualTitle')}</h3>
      <p className="text-muted-foreground text-sm">{t('dualHelp')}</p>
      <p className="text-sm">
        {t('dualPrimary')}: {draft.sourceFile?.filename ?? '—'} ·{' '}
        {t(
          draft.sourceFile?.kind === 'ipa_employer'
            ? 'dualEmployer'
            : draft.sourceFile?.kind === 'ipa_worker'
              ? 'dualWorker'
              : 'dualClassify'
        )}
      </p>
      {secondaryId && (
        <p className="text-sm">
          <a
            className="underline"
            href={
              '/api/hr/onboarding-file?' +
              new URLSearchParams({
                companyId,
                draftId: draft.id,
                slot: 'secondary',
              })
            }
            target="_blank"
            rel="noreferrer"
          >
            {t('dualSecondary')}: {draft.secondarySourceFile?.filename ?? '—'}
          </a>{' '}
          ·{' '}
          {t(
            draft.secondarySourceFile?.kind === 'ipa_employer'
              ? 'dualEmployer'
              : draft.secondarySourceFile?.kind === 'ipa_worker'
                ? 'dualWorker'
                : 'dualClassify'
          )}
        </p>
      )}
      <label className="block space-y-1">
        <span className="text-sm">{t('dualSelectFile')}</span>
        <Input
          type="file"
          accept="application/pdf"
          disabled={busy}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      <Button
        type="button"
        variant="outline"
        disabled={
          busy ||
          !file ||
          file.type !== 'application/pdf' ||
          file.size === 0 ||
          file.size > 8 * 1024 * 1024
        }
        onClick={() => void upload('secondary')}
      >
        {t(secondaryId ? 'dualReplace' : 'dualUpload')}
      </Button>
      {secondaryId && (
        <>
          {(['primary', 'secondary'] as const).map((slot) => {
            const item =
              slot === 'primary' ? draft.sourceFile : draft.secondarySourceFile;
            return item?.kind === 'ipa_unknown' ? (
              <div key={slot} className="space-x-2 text-sm">
                <span>
                  {t(slot === 'primary' ? 'dualPrimary' : 'dualSecondary')} ·{' '}
                  {t('dualClassify')}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void upload(slot, 'ipa_employer')}
                >
                  {t('dualEmployer')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void upload(slot, 'ipa_worker')}
                >
                  {t('dualWorker')}
                </Button>
              </div>
            ) : null;
          })}
          <p className="text-sm">{t('dualSalaryScope')}</p>
          {loading && <p role="status">{t('detecting')}</p>}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={samePerson}
              disabled={busy}
              onChange={(e) => {
                setSamePerson(e.target.checked);
                saveProgress({ samePerson: e.target.checked });
                setDirty(true);
              }}
            />
            {t('dualSamePerson')}
          </label>
          {conflict && (
            <p
              role="alert"
              className="rounded border border-amber-300 p-3 text-sm"
            >
              {t('dualIdentityConflict')}
            </p>
          )}
          <details
            open={conflict || undefined}
            className="space-y-2 rounded border p-3 text-sm"
          >
            <summary className="cursor-pointer">
              {t('dualConflictReason')}
            </summary>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={conflictConfirmed}
                disabled={busy}
                onChange={(e) => {
                  setConflictConfirmed(e.target.checked);
                  saveProgress({ identityConflictConfirmed: e.target.checked });
                  setDirty(true);
                }}
              />
              {t('dualConflictConfirm')}
            </label>
            <label className="block space-y-1">
              <span>{t('dualConflictReason')}</span>
              <Input
                value={conflictReason}
                maxLength={2000}
                disabled={busy}
                onChange={(e) => {
                  setConflictReason(e.target.value);
                  saveProgress({ identityConflictReason: e.target.value });
                  setDirty(true);
                }}
              />
            </label>
          </details>
          <div className="space-y-3">
            {ipaReviewFields.map((field) => (
              <div key={field} className="space-y-2 rounded border p-3">
                <strong className="text-sm">
                  {fieldLabel(
                    (currencyLabels as Record<string, string>)[field] ?? field
                  )}
                </strong>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(['primary', 'secondary', 'manual'] as const).map(
                    (source) => {
                      const candidate =
                        source === 'manual'
                          ? null
                          : ipaCandidate(
                              field,
                              candidates[source]?.fields ?? {}
                            );
                      return (
                        <label
                          key={source}
                          className="flex items-start gap-2 text-sm"
                        >
                          <input
                            type="radio"
                            name={'ipa-' + field}
                            checked={choices[field] === source}
                            disabled={
                              busy ||
                              (source !== 'manual' &&
                                (loading || candidate === null))
                            }
                            onChange={() => choose(field, source)}
                          />
                          <span>
                            {t('dualChoice.' + source)}
                            {source !== 'manual' && (
                              <>
                                :{' '}
                                {field === 'housingProvided' &&
                                (candidate === 'yes' || candidate === 'no')
                                  ? tDynamic('hr.' + candidate)
                                  : (candidate ?? '—')}
                              </>
                            )}
                          </span>
                        </label>
                      );
                    }
                  )}
                </div>
                <p className="text-muted-foreground text-xs">
                  {t('dualCurrent')}:{' '}
                  {field === 'housingProvided' &&
                  ['yes', 'no'].includes(values[field])
                    ? tDynamic('hr.' + values[field])
                    : values[field] || '—'}
                </p>
                {choices[field] === 'manual' && field === 'housingProvided' && (
                  <select
                    aria-label={fieldLabel(field)}
                    value={values[field] ?? ''}
                    disabled={busy}
                    onChange={(e) => {
                      setField(field, e.target.value);
                      setField('applicationConfirmed', '');
                      saveProgress({
                        values: { ...values, [field]: e.target.value },
                      });
                      setDirty(true);
                    }}
                    className="bg-background w-full rounded-md border p-2"
                  >
                    <option value="">—</option>
                    <option value="yes">{tDynamic('hr.yes')}</option>
                    <option value="no">{tDynamic('hr.no')}</option>
                  </select>
                )}
                {choices[field] === 'manual' && field !== 'housingProvided' && (
                  <Input
                    aria-label={fieldLabel(
                      (currencyLabels as Record<string, string>)[field] ?? field
                    )}
                    type={
                      field.endsWith('Cents') ||
                      field === 'weeklyHours' ||
                      field === 'workingDays'
                        ? 'number'
                        : 'text'
                    }
                    min={
                      field.endsWith('Cents') ||
                      field === 'weeklyHours' ||
                      field === 'workingDays'
                        ? '0'
                        : undefined
                    }
                    step={
                      field.endsWith('Cents')
                        ? '0.01'
                        : field === 'workingDays'
                          ? '0.5'
                          : field === 'weeklyHours'
                            ? 'any'
                            : undefined
                    }
                    value={values[field] ?? ''}
                    disabled={busy}
                    onChange={(e) => {
                      setField(field, e.target.value);
                      setField(
                        field.endsWith('Cents') ||
                          [
                            'weeklyHours',
                            'workingDays',
                            'industry',
                            'sbReference',
                            'cpfNumber',
                          ].includes(field)
                          ? 'applicationConfirmed'
                          : 'identityConfirmed',
                        ''
                      );
                      const identityField = [
                        'fullName',
                        'passportNumber',
                        'fin',
                      ].includes(field);
                      saveProgress({
                        values: { ...values, [field]: e.target.value },
                        ...(identityField
                          ? {
                              identityConflictConfirmed: false,
                              identityConflictReason: '',
                            }
                          : {}),
                      });
                      if (identityField) {
                        setConflictConfirmed(false);
                        setConflictReason('');
                      }
                      setDirty(true);
                    }}
                  />
                )}
              </div>
            ))}
          </div>
          <Button type="button" disabled={busy || loading} onClick={confirm}>
            {t('dualConfirm')}
          </Button>
          <p role="status" className="text-sm">
            {current ? t('dualConfirmed') : t('dualUnconfirmed')}
          </p>
        </>
      )}
    </section>
  );
}
