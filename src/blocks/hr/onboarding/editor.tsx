import { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  FileCheck2,
  Loader2,
  Save,
} from 'lucide-react';

import { intlLocale } from '@/config/locale';
import { displayTimeString } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { PersonCombobox } from '@/components/hr/person-combobox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { ApplicationStep } from './ApplicationStep';
import { ChecklistStep } from './ChecklistStep';
import { DualIpaReview } from './DualIpaReview';
import { useDraftEditor } from './editor-state';
import { IdentityStep } from './IdentityStep';
import { Draft, fieldLabel, Origin, Props, steps, t } from './shared';
import { SourceStep } from './SourceStep';

export function DraftEditor({
  initial,
  origin,
  closeEditor,
  onBackToList,
  ...props
}: Props & {
  initial: Draft | null;
  origin: Origin;
  closeEditor: React.MutableRefObject<(() => Promise<boolean>) | null>;
  onBackToList: () => void;
}) {
  const model = useDraftEditor({
    initial,
    origin,
    closeEditor,
    onBackToList,
    ...props,
  });
  const {
    draft,
    setDraft,
    step,
    setStep,
    file,
    setFile,
    source,
    setSource,
    sourceKind,
    setSourceKind,
    dragging,
    setDragging,
    dragDepth,
    selecting,
    extractionFailed,
    setExtractionFailed,
    warnings,
    setWarnings,
    error,
    setError,
    saving,
    setSaving,
    savedAt,
    setSavedAt,
    dirty,
    setDirty,
    client,
    defaults,
    showLegacyDeduction,
    form,
    dataValues,
    save,
    performSave,
    preview,
    commit,
    linkPersonId,
    setLinkPersonId,
    linkPerson,
    linkConfirmed,
    setLinkConfirmed,
    linkReason,
    setLinkReason,
    busy,
    chooseSource,
    missing,
    input,
    confirm,
  } = model;

  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={async () => {
            if ((!dirty && !file && !draft) || (await performSave()))
              onBackToList();
          }}
        >
          <ArrowLeft />
          {t('allDrafts')}
        </Button>
        <p
          className="text-muted-foreground flex items-center gap-1.5 text-xs"
          aria-live="polite"
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Save className="size-3.5" />
          )}
          {busy
            ? t('saving')
            : dirty || file
              ? t('unsaved')
              : savedAt
                ? t('saved') +
                  ' ' +
                  displayTimeString(new Date(savedAt), intlLocale(getLocale()))
                : t('notSaved')}
        </p>
      </div>
      <nav className="grid grid-cols-4 gap-2" aria-label={t('steps')}>
        {steps.map((name, index) => (
          <button
            type="button"
            key={name}
            disabled={busy}
            className={
              'rounded-lg border px-2 py-3 text-center text-xs sm:text-sm ' +
              (step === name
                ? 'border-primary bg-accent text-primary font-semibold'
                : 'text-muted-foreground hover:bg-accent/30')
            }
            aria-current={step === name ? 'step' : undefined}
            onClick={() => {
              if (name !== step) void performSave(name);
            }}
          >
            <span className="mb-1 block text-xs opacity-60">0{index + 1}</span>
            {t('step.' + name)}
          </button>
        ))}
      </nav>
      {error && (
        <div
          ref={errorRef}
          role="alert"
          tabIndex={-1}
          className="bg-destructive/5 text-destructive flex gap-2 rounded-lg border border-red-200 p-3 text-sm"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-2">
            <p>{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={onBackToList}
            >
              {t('discardToList')}
            </Button>
          </div>
        </div>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
        }}
        className="space-y-5"
      >
        <SourceStep {...model} />
        {step === 'source' && origin === 'ipa' && draft && (
          <form.Subscribe selector={(state) => state.values}>
            {(values) => (
              <DualIpaReview
                draft={draft}
                companyId={props.companyId}
                values={values}
                review={model.ipaReview}
                setReview={model.setIpaReview}
                setDraft={setDraft}
                setSourceKind={setSourceKind}
                setSavedAt={setSavedAt}
                save={() => save('source')}
                setField={(key, value) => form.setFieldValue(key, value)}
                setDirty={setDirty}
                setSaving={setSaving}
                setError={setError}
                busy={busy}
              />
            )}
          </form.Subscribe>
        )}
        <IdentityStep {...model} />
        <ApplicationStep {...model} />
        <ChecklistStep {...model} />
        {step === 'checklist' && (
          <section
            className="space-y-3 rounded-lg border p-4"
            aria-label={t('linkTitle')}
          >
            <h3 className="font-semibold">{t('linkTitle')}</h3>
            <p className="text-muted-foreground text-sm">
              {t('linkExplanation')}
            </p>
            <PersonCombobox
              value={linkPersonId}
              onChange={(value) => {
                setLinkPersonId(value);
                setLinkConfirmed(false);
                setLinkReason('');
              }}
              options={(props.existingPeople ?? []).map((p) => ({
                value: p.id,
                label: p.fullName,
                description: p.personnelCode || undefined,
                searchText: [p.passportNumber, p.fin].filter(Boolean).join(' '),
              }))}
              label={t('linkSelect')}
              placeholder={t('linkSearch')}
              emptyText={t('linkNoMatch')}
              limitText={t('linkRefine')}
              disabled={busy}
            />
            {linkPerson && (
              <div className="bg-muted space-y-3 rounded-md p-3 text-sm">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setLinkPersonId('');
                    setLinkConfirmed(false);
                    setLinkReason('');
                  }}
                >
                  {t('linkClear')}
                </Button>
                <p className="font-medium">{t('linkCompare')}</p>
                <form.Subscribe selector={(state) => state.values}>
                  {(values) => (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <strong>{t('linkExisting')}</strong>
                        <p>
                          {fieldLabel('fullName')}: {linkPerson.fullName}
                        </p>
                        <p>
                          {fieldLabel('passportNumber')}:{' '}
                          {linkPerson.passportNumber || '—'}
                        </p>
                        <p>
                          {fieldLabel('fin')}: {linkPerson.fin || '—'}
                        </p>
                        <p>
                          {fieldLabel('dob')}: {linkPerson.dob || '—'}
                        </p>
                      </div>
                      <div>
                        <strong>{t('linkDraft')}</strong>
                        <p>
                          {fieldLabel('fullName')}: {values.fullName || '—'}
                        </p>
                        <p>
                          {fieldLabel('passportNumber')}:{' '}
                          {values.passportNumber || '—'}
                        </p>
                        <p>
                          {fieldLabel('fin')}: {values.fin || '—'}
                        </p>
                        <p>
                          {fieldLabel('dob')}: {values.dob || '—'}
                        </p>
                      </div>
                    </div>
                  )}
                </form.Subscribe>
                <label className="block space-y-1">
                  <span>{t('linkReason')}</span>
                  <Input
                    value={linkReason}
                    maxLength={1000}
                    disabled={busy}
                    onChange={(e) => setLinkReason(e.target.value)}
                  />
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={linkConfirmed}
                    disabled={busy}
                    onChange={(e) => setLinkConfirmed(e.target.checked)}
                  />
                  <span>{t('linkConfirm')}</span>
                </label>
              </div>
            )}
          </section>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void performSave(step, true)}
          >
            <Save />
            {t('saveClose')}
          </Button>
          <div className="flex flex-wrap gap-2">
            {steps.indexOf(step) > 0 && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => void performSave(steps[steps.indexOf(step) - 1])}
              >
                <ArrowLeft />
                {t('back')}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void performSave()}
            >
              {saving && <Loader2 className="animate-spin" />}
              {t('saveDraft')}
            </Button>
            {step === 'checklist' ? (
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  commit.mutate();
                }}
              >
                {commit.isPending ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <FileCheck2 />
                )}
                {t('finish')}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void performSave(steps[steps.indexOf(step) + 1])}
              >
                {t('next')}
                <ArrowRight />
              </Button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
