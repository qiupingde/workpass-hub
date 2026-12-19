import { useEffect, useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { FileScan, Loader2, ScanLine, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import type { HrPerson } from '@/config/hr/types';
import { assessIdentity, sameValue } from '@/modules/hr/ipa-identity';
import { apiUpload } from '@/lib/api-client';
import { passportNotice } from '@/lib/hr-display';
import { parsePassportMrz } from '@/lib/hr-passport-mrz';
import { recognizePassportImage } from '@/lib/hr-passport-ocr';
import { TextField } from '@/components/form-field';
import { ChoiceField } from '@/components/hr/choice-field';
import {
  PersonCombobox,
  type PersonOption,
} from '@/components/hr/person-combobox';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const t = (key: string) => tDynamic('hr.' + key);
type Result = ReturnType<typeof parsePassportMrz>;
export type ReviewedPassport = {
  person: Record<string, string>;
  file: File | null;
  review: {
    issuingCountry: string;
    formatValid: boolean;
    checksValid: boolean;
    reviewed: true;
  };
};
export function PassportImport({
  companyId,
  people,
  initialPersonId,
  personOptions,
  onClose,
  onManual,
  onNewPersonReviewed,
  onPerson,
  onRefresh,
  run,
}: {
  companyId: string;
  people: HrPerson[];
  initialPersonId?: string;
  personOptions: PersonOption[];
  onClose: () => void;
  onManual: (personId?: string) => void;
  onNewPersonReviewed: (result: ReviewedPassport) => void;
  onPerson: (id: string) => void;
  onRefresh: () => Promise<unknown>;
  run: (
    action: string,
    data: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [personId, setPersonId] = useState(initialPersonId ?? '');
  const [text, setText] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl('');
      return;
    }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => () => controller.current?.abort(), []);
  const close = () => {
    controller.current?.abort();
    onClose();
  };
  const parse = (raw: string) => {
    const output = parsePassportMrz(raw);
    setResult(output);
    if (!output.formatValid) setError(t('passport.noMrz'));
    else setError('');
  };
  const recognize = async () => {
    if (!file) return;
    setError('');
    setBusy(true);
    setProgress(0);
    controller.current = new AbortController();
    try {
      const output = await recognizePassportImage(
        file,
        (event) => setProgress(event.progress),
        controller.current.signal
      );
      setText(output.text);
      parse(output.text);
    } catch (e) {
      if (!controller.current.signal.aborted)
        setError(
          (e as Error).message.includes(' / ')
            ? passportNotice((e as Error).message)
            : t('passport.failed')
        );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent className="hr-dialog max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t(result ? 'passport.review' : 'passport.import')}
          </DialogTitle>
          <DialogDescription>
            {t(result ? 'passport.reviewHelp' : 'passport.localHelp')}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <PassportReview
            result={result}
            file={file}
            previewUrl={url}
            existing={people.find((p) => p.id === personId)}
            companyId={companyId}
            onBack={() => setResult(null)}
            onClose={close}
            run={run}
            onPerson={onPerson}
            onRefresh={onRefresh}
            onNewPersonReviewed={onNewPersonReviewed}
          />
        ) : (
          <div className="space-y-5">
            <div className="block space-y-2 text-sm">
              <span>{t('field.personId')}</span>
              <PersonCombobox
                label={t('field.personId')}
                value={personId}
                onChange={setPersonId}
                disabled={busy}
                options={[
                  { value: '', label: t('createNewPerson') },
                  ...personOptions,
                ]}
                placeholder={t('personSearch')}
                emptyText={t('personSearchEmpty')}
                limitText={t('personSearchLimit')}
              />
            </div>
            <label className="border-primary/40 bg-accent/30 flex cursor-pointer flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-7">
              <FileScan className="text-primary size-8" />
              <span className="text-sm font-medium">
                {file?.name || t('passport.choose')}
              </span>
              <span className="text-muted-foreground text-center text-xs leading-5">
                {t('passport.photoHelp')}
              </span>
              <input
                className="max-w-full text-xs"
                aria-label={t('passport.choose')}
                type="file"
                accept="image/jpeg,image/png"
                disabled={busy}
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  setError('');
                  if (!selected) {
                    setFile(null);
                    return;
                  }
                  if (
                    !['image/jpeg', 'image/png'].includes(selected.type) ||
                    selected.size > 8 * 1024 * 1024
                  ) {
                    setError(t('passport.fileError'));
                    setFile(null);
                    return;
                  }
                  setFile(selected);
                }}
              />
            </label>
            {busy && (
              <div className="space-y-2 rounded-lg border p-4">
                <div className="flex justify-between text-sm">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin" />
                    {t('passport.recognizing')}
                  </span>
                  <span>
                    {Math.round(
                      Math.min(
                        100,
                        Math.max(0, progress > 1 ? progress : progress * 100)
                      )
                    )}
                    %
                  </span>
                </div>
                <progress
                  className="h-2 w-full accent-teal-600"
                  max="100"
                  value={Math.min(
                    100,
                    Math.max(0, progress > 1 ? progress : progress * 100)
                  )}
                />
                <p className="text-muted-foreground text-xs">
                  {t('passport.firstLoad')}
                </p>
              </div>
            )}
            {error && (
              <p
                className="bg-destructive/5 text-destructive rounded-lg p-3 text-sm"
                role="alert"
              >
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!file || busy} onClick={() => void recognize()}>
                <ScanLine />
                {t('passport.recognize')}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => onManual(personId)}
              >
                {t('passport.manual')}
              </Button>
            </div>
            <details className="rounded-lg border p-4">
              <summary className="cursor-pointer text-sm font-medium">
                {t('passport.paste')}
              </summary>
              <p className="text-muted-foreground my-3 text-xs leading-5">
                {t('passport.pasteHelp')}
              </p>
              <Textarea
                className="min-h-24 font-mono text-xs"
                aria-label={t('passport.mrzText')}
                placeholder={'P<...\n...'}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={busy}
              />
              <Button
                className="mt-3"
                variant="outline"
                disabled={!text.trim() || busy}
                onClick={() => parse(text)}
              >
                {t('passport.parse')}
              </Button>
            </details>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
function PassportReview({
  result,
  file,
  previewUrl,
  existing,
  companyId,
  onBack,
  onClose,
  run,
  onPerson,
  onRefresh,
  onNewPersonReviewed,
}: {
  result: Result;
  file: File | null;
  previewUrl: string;
  existing?: HrPerson;
  companyId: string;
  onBack: () => void;
  onClose: () => void;
  run: (
    action: string,
    data: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
  onPerson: (id: string) => void;
  onRefresh: () => Promise<unknown>;
  onNewPersonReviewed: (result: ReviewedPassport) => void;
}) {
  const [savedPerson, setSavedPerson] = useState<HrPerson | null>(null);
  const [recordSaved, setRecordSaved] = useState(false);
  const fields = result.fields;
  const scannedGender =
    fields.gender === 'M'
      ? 'male'
      : fields.gender === 'F'
        ? 'female'
        : fields.gender;
  // A scan onto an existing profile is evidence to compare, not a blind overwrite.
  const identity = existing
    ? assessIdentity(existing, {
        fullName: fields.fullName,
        passportNumber: fields.passportNumber,
        dob: fields.dob,
      })
    : null;
  const mismatch = identity?.status === 'mismatch';
  const scanned: Record<string, string> = {
    fullName: fields.fullName,
    passportNumber: fields.passportNumber,
    nationality: fields.nationality,
    gender: scannedGender,
    dob: fields.dob,
    passportExpiry: fields.passportExpiry,
  };
  const form = useForm({
    defaultValues: {
      // Reviewed profile values win for personal details; the passport
      // number and expiry come from the new scan (the point of a renewal).
      fullName: existing?.fullName || fields.fullName || '',
      passportNumber: fields.passportNumber || existing?.passportNumber || '',
      nationality: existing?.nationality || fields.nationality || '',
      gender: existing?.gender || scannedGender || '',
      dob: existing?.dob || fields.dob || '',
      passportExpiry: fields.passportExpiry || existing?.passportExpiry || '',
      reviewed: false,
      savePhoto: false,
      confirmIdentity: false,
      identityReason: '',
    },
    validators: {
      onSubmit: z.object({
        fullName: z.string().min(1, t('required')),
        passportNumber: z.string().min(1, t('required')),
        nationality: z.string(),
        gender: z.string(),
        dob: z.string(),
        passportExpiry: z.string(),
        reviewed: z.boolean().refine((v) => v, t('passport.reviewRequired')),
        savePhoto: z.boolean(),
        confirmIdentity: z
          .boolean()
          .refine((v) => !mismatch || v, t('passport.confirmIdentity')),
        identityReason: z
          .string()
          .refine((v) => !mismatch || !!v.trim(), t('required')),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        if (!existing) {
          const {
            reviewed,
            savePhoto,
            confirmIdentity,
            identityReason,
            ...person
          } = value;
          onNewPersonReviewed({
            person,
            file: savePhoto ? file : null,
            review: {
              issuingCountry: fields.issuingCountry,
              formatValid: result.formatValid,
              checksValid: result.checksValid,
              reviewed: true,
            },
          });
          return;
        }
        let person = savedPerson;
        if (!person) {
          const proposed = Object.fromEntries(
            Object.entries(value).filter(
              ([k, v]) =>
                ![
                  'reviewed',
                  'savePhoto',
                  'confirmIdentity',
                  'identityReason',
                ].includes(k) &&
                typeof v === 'string' &&
                v.trim() !== ''
            )
          );
          person = (await run('person.save', {
            ...(existing ?? { origin: 'passport', status: 'prospect' }),
            ...proposed,
            // The server repeats the comparison before saving.
            identityEvidence: Object.fromEntries(
              ['fullName', 'passportNumber', 'dob']
                .filter((k) => scanned[k])
                .map((k) => [k, scanned[k]])
            ),
            confirmIdentity: value.confirmIdentity,
            changeReason: mismatch
              ? value.identityReason.trim()
              : t('passport.reviewReason'),
          })) as unknown as HrPerson;
          setSavedPerson(person);
        }
        if (!recordSaved) {
          await run('record.save', {
            personId: person.id,
            kind: 'passport',
            title: t('record.passport') + ' · ' + value.passportNumber,
            reference: value.passportNumber,
            endOn: value.passportExpiry,
            detailsJson: {
              issuingCountry: fields.issuingCountry,
              formatValid: result.formatValid,
              checksValid: result.checksValid,
              reviewed: true,
              notes: t('passport.reviewReason'),
            },
          });
          setRecordSaved(true);
        }
        if (value.savePhoto && file) {
          const data = new FormData();
          data.set('companyId', companyId);
          data.set('personId', person.id);
          data.set('kind', 'passport');
          data.set('file', file);
          if (value.passportExpiry) data.set('expiresOn', value.passportExpiry);
          await apiUpload('/api/hr/documents', data);
        }
        await onRefresh();
        toast.success(t('passport.saved'));
        onPerson(person.id);
        onClose();
      } catch (e) {
        toast.error((e as Error).message);
        throw e;
      }
    },
  });
  const progressChecks = Object.entries(result.checks);
  const labels: {
    key:
      | 'fullName'
      | 'passportNumber'
      | 'nationality'
      | 'gender'
      | 'dob'
      | 'passportExpiry';
    type: string;
  }[] = [
    { key: 'fullName', type: 'text' },
    { key: 'passportNumber', type: 'text' },
    { key: 'nationality', type: 'text' },
    { key: 'gender', type: 'text' },
    { key: 'dob', type: 'date' },
    { key: 'passportExpiry', type: 'date' },
  ];
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => {});
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[170px_1fr]">
        {previewUrl && (
          <a
            href={previewUrl}
            target="_blank"
            rel="noreferrer"
            className="block"
          >
            <img
              src={previewUrl}
              alt={t('passport.preview')}
              className="bg-muted max-h-36 w-full rounded-lg border object-contain"
            />
          </a>
        )}
        <div className={previewUrl ? '' : 'sm:col-span-2'}>
          <p
            className={
              'text-sm font-medium ' +
              (result.checksValid ? 'text-primary' : 'text-amber-700')
            }
          >
            {t(
              result.checksValid
                ? 'passport.checksPassed'
                : 'passport.checksReview'
            )}
          </p>
          <p className="text-muted-foreground mt-1 text-xs leading-5">
            {t('passport.checksHelp')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {progressChecks.map(([name, check]) => (
              <span
                className={
                  'hr-pill ' + (check.valid ? 'hr-pill-good' : 'hr-pill-warn')
                }
                key={name}
              >
                {t('passport.check.' + name)} ·{' '}
                {t(
                  check.valid
                    ? 'passport.checkOk'
                    : check.valid === null
                      ? 'passport.checkUnknown'
                      : 'passport.checkFailed'
                )}
              </span>
            ))}
          </div>
        </div>
      </div>
      {!result.formatValid && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          {t('passport.noMrz')}
        </p>
      )}
      {result.corrections.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {t('passport.normalized')}
        </p>
      )}
      <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
        {labels.map(({ key, type }) => (
          <form.Field key={key} name={key}>
            {(field) => (
              <div>
                {key === 'gender' ? (
                  <div className="grid gap-2 text-sm">
                    <span>{t('field.gender')}</span>
                    <ChoiceField
                      label={t('field.gender')}
                      value={field.state.value}
                      onChange={field.handleChange}
                      options={[
                        ...['male', 'female', 'other'].map((v) => ({
                          value: v,
                          label: t('status.' + v),
                        })),
                        ...(field.state.value &&
                        !['male', 'female', 'other'].includes(field.state.value)
                          ? [
                              {
                                value: field.state.value,
                                label: field.state.value,
                              },
                            ]
                          : []),
                      ]}
                      labels={{
                        placeholder: t('choice.search'),
                        emptyText: t('choice.empty'),
                        limitText: t('choice.limit'),
                        clearLabel: t('choice.clear'),
                      }}
                    />
                  </div>
                ) : (
                  <TextField
                    field={field}
                    label={t('field.' + key)}
                    type={type}
                    required={key === 'fullName' || key === 'passportNumber'}
                  />
                )}
                {!!existing &&
                  !!scanned[key] &&
                  !!(existing as Record<string, unknown>)[key] &&
                  !sameValue(
                    key,
                    (existing as Record<string, unknown>)[key],
                    scanned[key]
                  ) && (
                    <p className="mt-2 text-xs text-amber-700">
                      {t(
                        field.state.value === scanned[key]
                          ? 'passport.storedWas'
                          : 'passport.scanShows'
                      )}{' '}
                      <span className="font-mono">
                        {field.state.value === scanned[key]
                          ? String((existing as Record<string, unknown>)[key])
                          : scanned[key]}
                      </span>
                    </p>
                  )}
                {(key === 'dob' || key === 'passportExpiry') &&
                  result.dateParts[key].raw && (
                    <div className="text-muted-foreground mt-2 text-xs">
                      <p>
                        {t('passport.centuryHelp')}{' '}
                        <span className="font-mono">
                          {result.dateParts[key].raw}
                        </span>
                      </p>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {result.dateParts[key].candidates.map((date) => (
                          <button
                            type="button"
                            className="hr-action rounded border px-2 py-1 text-xs"
                            key={date}
                            onClick={() => field.handleChange(date)}
                          >
                            {date}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
              </div>
            )}
          </form.Field>
        ))}
      </div>
      {identity && identity.status !== 'match' && (
        <p
          role="alert"
          className={
            'rounded-lg p-3 text-sm ' +
            (mismatch
              ? 'bg-destructive/5 text-destructive'
              : 'bg-amber-50 text-amber-800')
          }
        >
          {t(
            mismatch ? 'passport.identityMismatch' : 'passport.identityReview'
          )}
        </p>
      )}
      <div className="bg-background space-y-3 rounded-lg border p-4">
        {mismatch && (
          <>
            <form.Field name="confirmIdentity">
              {(field) => (
                <label className="flex items-start gap-3 text-sm leading-6">
                  <input
                    type="checkbox"
                    className="mt-1.5 size-4 shrink-0 accent-teal-700"
                    checked={field.state.value}
                    onChange={(e) => field.handleChange(e.target.checked)}
                    required
                  />
                  {t('passport.confirmIdentity')}
                </label>
              )}
            </form.Field>
            <form.Field name="identityReason">
              {(field) => (
                <TextField
                  field={field}
                  label={t('passport.identityReason')}
                  required
                />
              )}
            </form.Field>
          </>
        )}
        <form.Field name="reviewed">
          {(field) => (
            <label className="flex items-start gap-3 text-sm leading-6">
              <input
                type="checkbox"
                className="mt-1.5 size-4 shrink-0 accent-teal-700"
                checked={field.state.value}
                onChange={(e) => field.handleChange(e.target.checked)}
                required
              />
              {t('passport.confirmReview')}
            </label>
          )}
        </form.Field>
        {file && (
          <form.Field name="savePhoto">
            {(field) => (
              <label className="flex items-start gap-3 text-sm leading-6">
                <input
                  type="checkbox"
                  className="mt-1.5 size-4 shrink-0 accent-teal-700"
                  checked={field.state.value}
                  onChange={(e) => field.handleChange(e.target.checked)}
                />
                {t('passport.savePhoto')}
              </label>
            )}
          </form.Field>
        )}
      </div>
      {result.warnings.length > 0 && (
        <details className="rounded-lg border p-3">
          <summary className="text-muted-foreground cursor-pointer text-xs">
            {t('passport.warnings')}
          </summary>
          <ul className="text-muted-foreground mt-3 list-disc space-y-2 pl-4 text-xs leading-5">
            {result.warnings.map((warning, i) => (
              <li key={i}>{passportNotice(warning)}</li>
            ))}
          </ul>
        </details>
      )}
      <details className="rounded-lg border p-3">
        <summary className="text-muted-foreground cursor-pointer text-xs">
          {t('passport.rawMrz')}
        </summary>
        <pre className="mt-3 overflow-x-auto text-xs whitespace-pre">
          {result.rawLines.join('\n') || '—'}
        </pre>
      </details>
      <form.Subscribe selector={(s) => s.isSubmitting}>
        {(busy) => (
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              variant="outline"
              type="button"
              disabled={busy || !!savedPerson}
              onClick={onBack}
            >
              {t('passport.back')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t(existing ? 'passport.save' : 'passport.continueWizard')}
            </Button>
          </div>
        )}
      </form.Subscribe>
    </form>
  );
}
