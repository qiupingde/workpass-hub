import { useEffect, useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { localeNames, supportedLocales } from '@/config/locale';
import { apiUpload } from '@/lib/api-client';
import { TextField } from '@/components/form-field';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

import { ipaReviewFields, ipaReviewForDraftSave } from './dual-ipa';
import {
  onboardingCompletionKey,
  reviewedExistingPerson,
} from './existing-person-review';
import { useOnboardingNavigationGuard } from './navigation-guard';
import { mergeIpaProposal } from './preview-merge';
import {
  applicationFields,
  asText,
  CheckStatus,
  checkTitle,
  configurableProfileFields,
  currencyFields,
  Draft,
  DraftData,
  fieldLabel,
  IpaReview,
  legacyCurrencyFields,
  Origin,
  personFields,
  Preview,
  Props,
  Step,
  t,
  termNumberFields,
  termTextFields,
  trackedChecks,
} from './shared';

export function useDraftEditor({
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
  const [draft, setDraft] = useState<Draft | null>(initial);
  const [linkPersonId, setLinkPersonId] = useState('');
  const [confirmedLink, setConfirmedLink] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const [linkReason, setLinkReason] = useState('');
  const linkPerson = props.existingPeople?.find((p) => p.id === linkPersonId);
  const linkConfirmed = reviewedExistingPerson(linkPerson, confirmedLink);
  const setLinkConfirmed = (value: boolean) =>
    setConfirmedLink(
      value && linkPerson
        ? { id: linkPerson.id, version: linkPerson.version }
        : null
    );
  const [ipaReview, setIpaReview] = useState<IpaReview | undefined>(
    initial?.data.ipaReview
  );
  const [step, setStep] = useState<Step>(
    initial?.step ?? (props.initialPerson ? 'identity' : 'source')
  );
  // Returning to identity review or selecting another profile requires a fresh
  // confirmation; a background refresh changing the profile also invalidates it.
  useEffect(
    () => setConfirmedLink(null),
    [step, linkPersonId, linkPerson?.version]
  );
  const [file, setFile] = useState<File | null>(props.initialFile ?? null);
  const [source, setSource] = useState(
    initial?.data.source ?? { kind: origin }
  );
  const [sourceKind, setSourceKind] = useState(
    initial?.sourceFile?.kind ?? (origin === 'ipa' ? 'ipa_unknown' : 'passport')
  );
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const selecting = useRef(false);
  const [extractionFailed, setExtractionFailed] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(initial?.updatedAt ?? 0);
  const [dirty, setDirty] = useState(
    Boolean(props.initialPerson || props.initialFile)
  );
  const client = useQueryClient();
  const defaults: Record<string, string> = {};
  for (const key of personFields)
    defaults[key] = asText(
      initial?.data.person[key] ?? props.initialPerson?.[key]
    );
  defaults.payslipLocale ||= 'auto';
  for (const key of applicationFields)
    defaults[key] = asText(initial?.data.application[key]);
  defaults.employerName ||= props.companyName;
  defaults.employerUen ||= props.companyUen ?? '';
  for (const key of [...currencyFields, ...legacyCurrencyFields])
    defaults[key] =
      initial?.data.salaryTerms?.[key] == null
        ? ''
        : (Number(initial.data.salaryTerms[key]) / 100).toFixed(2);
  for (const key of termNumberFields)
    defaults[key] = asText(initial?.data.salaryTerms?.[key]);
  for (const key of [...termTextFields, 'housingProvided'] as const)
    defaults[key] = asText(initial?.data.salaryTerms?.[key]);
  const showLegacyDeduction = defaults.fixedDeductionCents !== '';
  for (const key of [
    ...trackedChecks,
    ...configurableProfileFields.map((field) => 'profile_' + field),
  ]) {
    const item = initial?.data.checklist.find((item) => item.key === key);
    defaults['check_' + key] =
      item?.status ??
      ((key === 'sourceDocument' && initial?.sourceFileId) ||
      (key === 'reference' && origin === 'passport')
        ? 'done'
        : 'pending');
    defaults['note_' + key] = item?.notes ?? '';
  }
  for (const key of [
    'identityConfirmed',
    'applicationConfirmed',
    'checklistConfirmed',
  ] as const)
    defaults[key] =
      initial?.data.review[key] ||
      (key === 'identityConfirmed' && props.initialPassportReview?.reviewed)
        ? 'yes'
        : '';
  const form = useForm({
    defaultValues: defaults,
    validators: { onSubmit: z.record(z.string(), z.string()) },
  });
  const dataValues = (): DraftData => {
    const values = form.state.values;
    const person = {
      ...initial?.data.person,
      ...(props.initialPassportReview
        ? {
            detailsJson: {
              ...(typeof initial?.data.person.detailsJson === 'object' &&
              initial.data.person.detailsJson
                ? (initial.data.person.detailsJson as Record<string, unknown>)
                : {}),
              passportReview: props.initialPassportReview,
            },
          }
        : {}),
      ...Object.fromEntries(personFields.map((key) => [key, values[key]])),
    };
    const application = {
      ...initial?.data.application,
      ...Object.fromEntries(applicationFields.map((key) => [key, values[key]])),
    };
    const salaryTerms = Object.fromEntries([
      ...[...currencyFields, ...legacyCurrencyFields]
        .filter((key) => values[key] !== '')
        .map((key) => [key, Math.round(Number(values[key]) * 100)]),
      ...termNumberFields
        .filter((key) => values[key] !== '')
        .map((key) => [key, Number(values[key])]),
      ...[...termTextFields, 'housingProvided']
        .filter((key) => values[key]?.trim())
        .map((key) => [key, values[key].trim()]),
    ]);
    const preservedReview = ipaReviewForDraftSave(
      ipaReview,
      draft?.sourceFileId,
      draft?.secondarySourceFileId,
      values
    );
    return {
      person,
      application,
      source: {
        ...source,
        ...(file ? { filename: file.name, mime: file.type } : {}),
      },
      ...(preservedReview ? { ipaReview: preservedReview } : {}),
      ...(Object.keys(salaryTerms).length ? { salaryTerms } : {}),
      checklist: [
        ...(initial?.data.checklist.filter(
          (item) =>
            !trackedChecks.includes(
              item.key as (typeof trackedChecks)[number]
            ) && !item.key.startsWith('profile_')
        ) ?? []),
        ...trackedChecks
          .filter((key) => origin === 'ipa' || key !== 'reference')
          .map((key) => ({
            key,
            title: checkTitle(key),
            status: values['check_' + key] as CheckStatus,
            notes: values['note_' + key],
          })),
        ...configurableProfileFields
          .filter(
            (key) =>
              draft?.policy?.rules[key] === 'deferrable' && !values[key]?.trim()
          )
          .map((key) => ({
            key: 'profile_' + key,
            title: fieldLabel(key),
            status: values['check_profile_' + key] as CheckStatus,
            notes: values['note_profile_' + key],
          })),
      ],
      review: {
        identityConfirmed: values.identityConfirmed === 'yes',
        applicationConfirmed: values.applicationConfirmed === 'yes',
        checklistConfirmed: values.checklistConfirmed === 'yes',
      },
    };
  };
  const save = async (
    nextStep: Step = step,
    overrideSource?: DraftData['source'],
    uploadKind?: string,
    fileOverride?: File | null
  ): Promise<Draft> => {
    const pendingFile = fileOverride === undefined ? file : fileOverride;
    const data = dataValues();
    if (overrideSource) data.source = overrideSource;
    let result = (await props.run('onboarding.save', {
      ...(draft ? { id: draft.id, version: draft.version } : {}),
      origin,
      step: nextStep,
      data,
    })) as unknown as Draft;
    setDraft(result);
    setSavedAt(result.updatedAt);
    setSource(result.data.source);
    setDirty(false);
    await client.invalidateQueries({
      queryKey: ['hr-onboarding', props.companyId],
    });
    if (
      pendingFile ||
      (uploadKind &&
        result.sourceFileId &&
        result.sourceFile?.kind !== uploadKind)
    ) {
      const upload = new FormData();
      upload.set('companyId', props.companyId);
      upload.set('draftId', result.id);
      upload.set('version', String(result.version));
      upload.set('kind', uploadKind ?? sourceKind);
      if (pendingFile) upload.set('file', pendingFile);
      try {
        const attached = await apiUpload<{ draft: Draft }>(
          '/api/hr/onboarding-file',
          upload
        );
        result = attached.draft;
        setDraft(result);
        setSavedAt(result.updatedAt);
        setSource(result.data.source);
        if (result.sourceFile?.kind) setSourceKind(result.sourceFile.kind);
        for (const key of [
          'identityConfirmed',
          'applicationConfirmed',
          'checklistConfirmed',
        ] as const)
          form.setFieldValue(key, result.data.review[key] ? 'yes' : '');
        setFile(null);
      } catch (cause) {
        throw new Error(t('fileSaveFailed') + ' ' + (cause as Error).message);
      }
    }
    return result;
  };
  const performSave = async (next: Step = step, close = false) => {
    if (saving || preview.isPending || commit.isPending) return false;
    setSaving(true);
    setError('');
    try {
      await save(next);
      setStep(next);
      if (close) props.onClose();
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const preview = useMutation({
    mutationFn: async (selectedFile?: File) => {
      const candidate = selectedFile ?? file;
      if (!candidate && !draft?.sourceFileId) throw new Error(t('choosePdf'));
      const data = new FormData();
      data.set('companyId', props.companyId);
      if (candidate) data.set('file', candidate);
      else data.set('draftId', draft!.id);
      return apiUpload<Preview>('/api/hr/ipa/preview', data);
    },
    onSuccess: async (result, selectedFile) => {
      const candidate = selectedFile ?? file;
      const conflicts: string[] = [];
      const fillIfEmpty = (key: string, incoming: string) => {
        const existing = form.state.values[key] ?? '';
        const result = mergeIpaProposal(existing, incoming);
        if (result.conflict) conflicts.push(key);
        if (result.value !== existing) form.setFieldValue(key, result.value);
      };
      const kind =
        result.kind === 'ipa_worker' || result.kind === 'ipa_employer'
          ? result.kind
          : 'ipa_unknown';
      for (const key of personFields)
        if (result.fields[key] != null && result.fields[key] !== '')
          fillIfEmpty(key, String(result.fields[key]));
      const mapping = {
        employer: 'employerName',
        appliedOn: 'submittedOn',
        ipaExpiry: 'ipaExpiry',
        reference: 'reference',
        employerUen: 'employerUen',
        cpfNumber: 'cpfNumber',
      };
      for (const [from, to] of Object.entries(mapping))
        if (result.fields[from] != null)
          fillIfEmpty(to, String(result.fields[from]));
      for (const [from, to] of Object.entries({
        salaryCents: 'basicSalaryCents',
        fixedAllowanceCents: 'fixedAllowanceCents',
        monthlySalaryCents: 'monthlySalaryCents',
        housingDeductionCents: 'housingDeductionCents',
        deductionsCents: 'otherDeductionCents',
        otRateCents: 'otRateCents',
        dailyRateCents: 'dailyRateCents',
        levyCents: 'levyCents',
      }))
        if (result.fields[from] != null)
          fillIfEmpty(to, (Number(result.fields[from]) / 100).toFixed(2));
      for (const key of [
        ...termNumberFields,
        ...termTextFields,
        'housingProvided',
      ] as const)
        if (result.fields[key] != null && result.fields[key] !== '')
          fillIfEmpty(key, String(result.fields[key]));
      for (const key of [
        'identityConfirmed',
        'applicationConfirmed',
        'checklistConfirmed',
      ])
        form.setFieldValue(key, '');
      const metadata = {
        ...source,
        kind: 'ipa',
        ...(candidate
          ? { filename: candidate.name, mime: candidate.type }
          : {}),
      };
      setSource(metadata);
      setSourceKind(kind);
      setExtractionFailed(false);
      setWarnings(result.warnings);
      setDirty(true);
      setSaving(true);
      try {
        const next = kind === 'ipa_unknown' ? 'source' : 'identity';
        await save(next, metadata, kind, candidate ?? null);
        setStep(next);
        if (conflicts.length)
          setError(
            t('extractionConflict') + ' ' + conflicts.map(fieldLabel).join(', ')
          );
      } catch (cause) {
        setError((cause as Error).message);
      } finally {
        setSaving(false);
      }
    },
    onError: async (cause: Error, selectedFile) => {
      const candidate = selectedFile ?? file;
      setExtractionFailed(true);
      setWarnings(['unrecognised_template']);
      // A scan can still be retained for manual entry; do not invent a copy type.
      if (candidate) {
        setSourceKind('ipa_unknown');
        setSaving(true);
        try {
          await save(
            'source',
            { kind: 'ipa', filename: candidate.name, mime: candidate.type },
            'ipa_unknown',
            candidate
          );
          setStep('source');
          setError('');
        } catch (saveError) {
          setError(t('extractionFailed') + ' ' + (saveError as Error).message);
        } finally {
          setSaving(false);
        }
      } else {
        setError(cause.message);
      }
    },
    onSettled: () => {
      selecting.current = false;
    },
  });
  const commit = useMutation({
    mutationFn: async () => {
      if (
        linkPersonId &&
        (!linkPerson || !linkConfirmed || linkReason.trim().length < 5)
      )
        throw new Error(t('linkRequireReview'));
      if (draft) {
        const latest = await props.run('onboarding.get', { id: draft.id });
        if (latest.status === 'committed') {
          if (linkPerson && latest.personId !== linkPerson.id)
            throw new Error(t('linkCommittedElsewhere'));
          return latest;
        }
      }
      const current = await save('checklist');
      if (!current.readiness.ready) throw new Error(t('finishMissing'));
      return props.run('onboarding.commit', {
        id: current.id,
        version: current.version,
        ...(linkPerson
          ? {
              existingPerson: {
                id: linkPerson.id,
                version: linkPerson.version,
                identityConfirmed: true,
                reason: linkReason.trim(),
              },
            }
          : {}),
      });
    },
    onSuccess: async (result) => {
      await props.onRefresh();
      await client.invalidateQueries({
        queryKey: ['hr-onboarding', props.companyId],
      });
      toast.success(
        t(onboardingCompletionKey(linkPerson?.id, result.personId))
      );
      props.onCommitted({
        personId: String(result.personId),
        applicationId: result.applicationId
          ? String(result.applicationId)
          : null,
      });
      props.onClose();
    },
    onError: (cause: Error) => setError(cause.message),
  });
  const busy = saving || preview.isPending || commit.isPending;
  useOnboardingNavigationGuard(dirty || Boolean(file), busy);
  const chooseSource = (candidates: FileList | File[]) => {
    if (busy || selecting.current) return;
    setDragging(false);
    dragDepth.current = 0;
    setError('');
    if (candidates.length !== 1) {
      setError(t('oneFileOnly'));
      return;
    }
    const selected = candidates[0];
    const types =
      origin === 'ipa' ? ['application/pdf'] : ['image/jpeg', 'image/png'];
    if (selected.size > 8 * 1024 * 1024 || !types.includes(selected.type)) {
      setError(t('fileInvalid'));
      return;
    }
    setFile(selected);
    setDirty(true);
    setWarnings([]);
    setExtractionFailed(false);
    for (const key of [
      'identityConfirmed',
      'applicationConfirmed',
      'checklistConfirmed',
    ])
      form.setFieldValue(key, '');
    if (origin === 'ipa') {
      setSourceKind('ipa_unknown');
      selecting.current = true;
      preview.mutate(selected);
    }
  };
  useEffect(() => {
    closeEditor.current = async () =>
      busy ? false : !dirty && !file ? true : performSave();
    return () => {
      closeEditor.current = null;
    };
  });
  const missing = (values: Record<string, string>) => {
    const needed = [
      'fullName',
      'passportNumber',
      'nationality',
      'employerName',
      ...(origin === 'ipa'
        ? [
            'ipaExpiry',
            ...(values.check_reference === 'deferred' &&
            values.note_reference?.trim()
              ? []
              : ['reference']),
          ]
        : []),
      ...configurableProfileFields.filter((key) => {
        const mode = draft?.policy?.rules[key];
        return (
          mode === 'required' ||
          (mode === 'deferrable' &&
            !(
              values['check_profile_' + key] === 'deferred' &&
              values['note_profile_' + key]?.trim()
            ))
        );
      }),
    ];
    return needed.filter((key) => !values[key]?.trim());
  };
  const input = (
    key: string,
    group: 'identity' | 'application',
    type = 'text'
  ) => (
    <form.Field key={key} name={key}>
      {(field) => (
        <div
          onChangeCapture={() => {
            setDirty(true);
            if ((ipaReviewFields as readonly string[]).includes(key))
              setIpaReview(undefined);
            form.setFieldValue(group + 'Confirmed', '');
          }}
        >
          {key === 'gender' ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">{fieldLabel(key)}</p>
              <ToggleGroup
                aria-label={fieldLabel(key)}
                className="flex-wrap"
                variant="outline"
                spacing={2}
                disabled={busy}
                value={[
                  ['male', 'm'].includes(field.state.value.toLowerCase())
                    ? 'male'
                    : ['female', 'f'].includes(field.state.value.toLowerCase())
                      ? 'female'
                      : field.state.value,
                ]}
                onValueChange={(values) => {
                  field.handleChange(values[0] ?? '');
                  setDirty(true);
                  form.setFieldValue('identityConfirmed', '');
                }}
              >
                {['male', 'female', 'other'].map((gender) => (
                  <ToggleGroupItem key={gender} value={gender}>
                    {tDynamic('hr.status.' + gender)}
                  </ToggleGroupItem>
                ))}
                {field.state.value &&
                  field.state.value !== 'other' &&
                  !['male', 'm', 'female', 'f'].includes(
                    field.state.value.toLowerCase()
                  ) && (
                    <ToggleGroupItem value={field.state.value}>
                      {field.state.value}
                    </ToggleGroupItem>
                  )}
              </ToggleGroup>
            </div>
          ) : key === 'payslipLocale' ? (
            <label className="space-y-2 text-sm font-medium">
              <span>{fieldLabel(key)}</span>
              <select
                className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                value={field.state.value}
                disabled={busy}
                onChange={(event) => field.handleChange(event.target.value)}
              >
                <option value="auto">
                  {tDynamic('hr.payslipLanguageAuto')}
                </option>
                {supportedLocales.map((locale) => (
                  <option key={locale} value={locale}>
                    {localeNames[locale]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <TextField
              field={field}
              label={fieldLabel(
                key === 'reference' ? 'applicationReference' : key
              )}
              type={type}
              disabled={busy}
            />
          )}
          <form.Subscribe selector={(state) => state.values}>
            {(values) =>
              missing(values).includes(key) ? (
                <p className="mt-1 text-xs text-amber-700">
                  {t('neededToFinish')}
                </p>
              ) : null
            }
          </form.Subscribe>
        </div>
      )}
    </form.Field>
  );
  const confirm = (
    key: 'identityConfirmed' | 'applicationConfirmed' | 'checklistConfirmed'
  ) => (
    <form.Field name={key}>
      {(field) => (
        <label className="bg-accent/30 flex items-start gap-3 rounded-lg border p-4 text-sm leading-6">
          <input
            type="checkbox"
            className="mt-1.5 size-4 shrink-0 accent-teal-700"
            checked={field.state.value === 'yes'}
            disabled={busy}
            onChange={(event) => {
              field.handleChange(event.target.checked ? 'yes' : '');
              setDirty(true);
            }}
          />
          {t(key)}
        </label>
      )}
    </form.Field>
  );
  return {
    initial,
    origin,
    closeEditor,
    onBackToList,
    props,
    draft,
    setDraft,
    ipaReview,
    setIpaReview,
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
  };
}
export type DraftEditorState = ReturnType<typeof useDraftEditor>;
