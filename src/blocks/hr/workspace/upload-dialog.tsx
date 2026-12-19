import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';

import {
  type HrApplication,
  type HrDocument,
  type HrPerson,
  type HrRecord,
} from '@/config/hr/types';
import { assessIdentity, sameValue } from '@/modules/hr/ipa-identity';
import { apiUpload } from '@/lib/api-client';
import { ChoiceField } from '@/components/hr/choice-field';
import {
  PersonCombobox,
  type PersonOption,
} from '@/components/hr/person-combobox';
import {
  RecordForm,
  type FormField,
  type FormSpec,
} from '@/components/hr/record-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import {
  cents,
  choiceLabels,
  decimal,
  newField,
  parseDetails,
  t,
} from './helpers';
import { IpaPreview } from './types';

const IPA_PERSON_KEYS = [
  'fullName',
  'passportNumber',
  'nationality',
  'dob',
  'gender',
  'fin',
  'wpNumber',
  'occupation',
] as const;
/** Review field → stored salary_terms detail key. */
const SALARY_KEYS: Record<string, string> = {
  salary: 'basicSalaryCents',
  allowance: 'fixedAllowanceCents',
  monthlySalary: 'monthlySalaryCents',
  housingDeduction: 'housingDeductionCents',
  otherDeduction: 'otherDeductionCents',
  otRate: 'otRateCents',
  dailyRate: 'dailyRateCents',
  levy: 'levyCents',
  weeklyHours: 'weeklyHours',
  workingDays: 'workingDays',
  industry: 'industry',
  sbReference: 'sbReference',
  housingProvided: 'housingProvided',
};
const NUMERIC = new Set([
  ...Object.keys(SALARY_KEYS).filter(
    (k) => !['industry', 'sbReference', 'housingProvided'].includes(k)
  ),
]);
const differs = (name: string, a: string, b: string) =>
  NUMERIC.has(name) ? Number(a) !== Number(b) : !sameValue(name, a, b);
/** Review field → the server's explicit-change key. */
const PAYLOAD_KEYS: Record<string, string> = {
  ...Object.fromEntries(IPA_PERSON_KEYS.map((k) => [k, 'person.' + k])),
  employerName: 'application.employerName',
  reference: 'application.reference',
  submittedOn: 'application.submittedOn',
  ipaExpiry: 'application.ipaExpiry',
  ...Object.fromEntries(
    Object.entries(SALARY_KEYS).map(([k, v]) => [k, 'salary.' + v])
  ),
};

export function UploadDialog({
  mode,
  companyId,
  initialPersonId,
  personOptions,
  people,
  applications,
  records,
  companyName,
  sourceContext,
  previousDocument,
  onClose,
  onRefresh,
  run,
  onPerson,
}: {
  mode: 'document' | 'ipa';
  companyId: string;
  initialPersonId: string;
  personOptions: PersonOption[];
  people: HrPerson[];
  applications: HrApplication[];
  records: HrRecord[];
  companyName: string;
  sourceContext?: { type: string; id: string; personId: string } | null;
  previousDocument?: HrDocument | null;
  onClose: () => void;
  onRefresh: () => Promise<unknown>;
  run: (
    action: string,
    data: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
  onPerson: (id: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [pid, setPid] = useState(
    previousDocument?.personId ?? sourceContext?.personId ?? initialPersonId
  );
  const [aid, setAid] = useState(previousDocument?.applicationId ?? '');
  const [kind, setKind] = useState(
    previousDocument?.kind ?? (sourceContext ? 'payment_receipt' : 'passport')
  );
  const [expiresOn, setExpiresOn] = useState(previousDocument?.expiresOn ?? '');
  const [linkedRecordId, setLinkedRecordId] = useState('');
  const [preview, setPreview] = useState<IpaPreview | null>(null);
  const uploadMutation = useMutation({
    mutationFn: async (selectedFile?: File) => {
      const chosen = selectedFile ?? file;
      if (!chosen) throw Error(t('chooseFile'));
      const data = new FormData();
      data.set('companyId', companyId);
      data.set('file', chosen);
      if (mode === 'ipa') {
        if (!pid) throw Error(t('choosePerson'));
        const result = await apiUpload<IpaPreview>('/api/hr/ipa/preview', data);
        setPreview(result);
      } else {
        if (!pid) throw Error(t('choosePerson'));
        data.set('personId', pid);
        data.set('kind', kind);
        if (previousDocument) {
          data.set('supersedesId', previousDocument.id);
          if (previousDocument.sourceType)
            data.set('sourceType', previousDocument.sourceType);
          if (previousDocument.sourceId)
            data.set('sourceId', previousDocument.sourceId);
        }
        if (sourceContext) {
          data.set('sourceType', sourceContext.type);
          data.set('sourceId', sourceContext.id);
        }
        if (!sourceContext && !previousDocument && linkedRecordId) {
          data.set('sourceType', 'record');
          data.set('sourceId', linkedRecordId);
        }
        if (aid) data.set('applicationId', aid);
        if (expiresOn) data.set('expiresOn', expiresOn);
        await apiUpload('/api/hr/documents', data);
        await onRefresh();
        toast.success(t('saved'));
        onClose();
      }
    },
    onError: (e: Error) => {
      setFileError(e.message);
      toast.error(e.message);
    },
  });
  const chooseFiles = (files: File[]) => {
    if (uploadMutation.isPending) return;
    setFileError('');
    if (files.length !== 1) {
      setFileError(t('oneFileOnly'));
      return;
    }
    const selected = files[0];
    const allowed =
      mode === 'ipa'
        ? ['application/pdf']
        : ['application/pdf', 'image/jpeg', 'image/png'];
    if (
      !allowed.includes(selected.type) ||
      selected.size === 0 ||
      selected.size > 8 * 1024 * 1024
    ) {
      setFileError(t(mode === 'ipa' ? 'ipaFileInvalid' : 'fileInvalid'));
      return;
    }
    setFile(selected);
    if (mode === 'ipa') uploadMutation.mutate(selected);
  };
  if (preview && file) {
    const existing = people.find((p) => p.id === pid);
    const oldApp = applications.find((a) => a.id === aid);
    const oldTerms = aid
      ? records
          .filter((r) => r.applicationId === aid && r.kind === 'salary_terms')
          .sort((a, b) => b.createdAt - a.createdAt)[0]
      : undefined;
    const termsDetails = parseDetails(oldTerms?.detailsJson);
    const f = preview.fields;
    const has = (v: unknown) => v != null && v !== '';
    const identity = existing
      ? assessIdentity(existing, {
          fullName: f.fullName as string,
          passportNumber: f.passportNumber as string,
          fin: f.fin as string,
          dob: f.dob as string,
        })
      : null;
    // Reviewed (stored) values win; the IPA value is shown next to each field.
    const stored: Record<string, string> = {};
    const reviewField = (
      name: string,
      label: string,
      type: string,
      storedValue: unknown,
      extracted: unknown,
      required = false,
      shown: (v: unknown) => string = (v) => String(v)
    ): FormField => {
      const keep = has(storedValue) ? shown(storedValue) : '';
      const ipa = has(extracted) ? shown(extracted) : '';
      stored[name] = keep;
      return {
        ...newField(name, label, type, keep || ipa, required),
        help: !ipa
          ? t('ipaFieldTyped')
          : keep && differs(name, keep, ipa)
            ? `${t('ipaFieldConflict')} ${ipa}. ${t('ipaFieldKept')}`
            : t('ipaFieldExtracted'),
      };
    };
    const moneyField = (name: string, label: string, key: string) => ({
      ...reviewField(
        name,
        label,
        'number',
        termsDetails[SALARY_KEYS[name]] ??
          (name === 'otherDeduction'
            ? termsDetails.deductionsCents
            : undefined) ??
          (name === 'salary' ? termsDetails.salaryCents : undefined),
        f[key],
        false,
        (v) => decimal(Number(v))
      ),
      min: '0',
      step: '0.01',
      inputMode: 'decimal' as const,
    });
    const review: FormSpec = {
      title: t('reviewIpa'),
      description:
        t(
          preview.kind === 'ipa_employer'
            ? 'ipaDetectedEmployer'
            : preview.kind === 'ipa_worker'
              ? 'ipaDetectedWorker'
              : 'ipaDetectedUnknown'
        ) +
        ' ' +
        t('ipaReviewHelp') +
        (preview.warnings.length
          ? ' ' + preview.warnings.map((w) => t('warning.' + w)).join(' ')
          : '') +
        (identity?.status === 'mismatch'
          ? ' ' + t('ipaIdentityMismatch')
          : identity?.status === 'review'
            ? ' ' + t('ipaIdentityReview')
            : ''),
      submitLabel: t('confirmImport'),
      fields: [
        ...(identity?.status === 'mismatch'
          ? [
              {
                ...newField(
                  'confirmIdentity',
                  'confirmIdentity',
                  'text',
                  '',
                  true
                ),
                label: t('ipaConfirmIdentity'),
                options: [{ value: 'yes', label: t('yes') }],
              },
              {
                ...newField('changeReason', 'changeReason', 'text', '', true),
                label: t('ipaIdentityReason'),
              },
            ]
          : []),
        reviewField(
          'fullName',
          'fullName',
          'text',
          existing?.fullName,
          f.fullName,
          true
        ),
        reviewField(
          'passportNumber',
          'passportNumber',
          'text',
          existing?.passportNumber,
          f.passportNumber
        ),
        reviewField(
          'nationality',
          'nationality',
          'text',
          existing?.nationality,
          f.nationality
        ),
        reviewField('dob', 'dob', 'date', existing?.dob, f.dob),
        reviewField('gender', 'gender', 'text', existing?.gender, f.gender),
        reviewField('fin', 'fin', 'text', existing?.fin, f.fin),
        reviewField(
          'wpNumber',
          'wpNumber',
          'text',
          existing?.wpNumber,
          f.wpNumber
        ),
        reviewField(
          'occupation',
          'occupation',
          'text',
          existing?.occupation,
          f.occupation
        ),
        {
          ...reviewField(
            'employerName',
            'employerName',
            'text',
            oldApp?.employerName,
            f.employer,
            true
          ),
          // Company name is a typed default, not an extracted value.
          value: String(oldApp?.employerName || f.employer || companyName),
        },
        reviewField(
          'reference',
          'applicationReference',
          'text',
          oldApp?.reference,
          undefined
        ),
        reviewField(
          'submittedOn',
          'submittedOn',
          'date',
          oldApp?.submittedOn,
          f.appliedOn
        ),
        reviewField(
          'ipaExpiry',
          'ipaExpiry',
          'date',
          oldApp?.ipaExpiry,
          f.ipaExpiry
        ),
        moneyField('salary', 'basicSalary', 'salaryCents'),
        moneyField('allowance', 'allowance', 'fixedAllowanceCents'),
        moneyField('monthlySalary', 'monthlySalary', 'monthlySalaryCents'),
        moneyField(
          'housingDeduction',
          'housingDeduction',
          'housingDeductionCents'
        ),
        moneyField('otherDeduction', 'otherDeduction', 'deductionsCents'),
        moneyField('otRate', 'otRate', 'otRateCents'),
        moneyField('dailyRate', 'dailyRate', 'dailyRateCents'),
        moneyField('levy', 'levy', 'levyCents'),
        {
          ...reviewField(
            'weeklyHours',
            'weeklyHours',
            'number',
            termsDetails.weeklyHours,
            f.weeklyHours
          ),
          min: '0',
          max: '168',
          step: '0.5',
        },
        {
          ...reviewField(
            'workingDays',
            'workingDays',
            'number',
            termsDetails.workingDays,
            f.workingDays
          ),
          min: '0',
          max: '7',
          step: '0.5',
        },
        reviewField(
          'industry',
          'industry',
          'text',
          termsDetails.industry,
          f.industry
        ),
        reviewField(
          'sbReference',
          'sbReference',
          'text',
          termsDetails.sbReference,
          f.sbReference
        ),
        {
          ...reviewField(
            'housingProvided',
            'housingProvided',
            'text',
            termsDetails.housingProvided,
            f.housingProvided
          ),
          options: ['yes', 'no'].map((value) => ({ value, label: t(value) })),
        },
      ],
      onSubmit: async (values) => {
        if (!existing) throw Error(t('choosePerson'));
        // A value that differs from the reviewed one was edited on purpose.
        const acceptChanges = Object.entries(PAYLOAD_KEYS)
          .filter(
            ([name]) =>
              stored[name] &&
              values[name] &&
              differs(name, stored[name], values[name])
          )
          .map(([, key]) => key);
        const amount = (v: string) => (v ? cents(v) : null);
        const count = (v: string) => (v ? Number(v) : null);
        const payload = {
          personId: existing.id,
          personVersion: existing.version,
          applicationId: oldApp?.id ?? null,
          applicationVersion: oldApp?.version,
          person: Object.fromEntries(
            IPA_PERSON_KEYS.map((k) => [k, values[k] ?? ''])
          ),
          application: {
            employerName: values.employerName,
            reference: values.reference,
            submittedOn: values.submittedOn,
            ipaExpiry: values.ipaExpiry,
            officialStatus: t('status.ipa_approved'),
          },
          salary: {
            basicSalaryCents: amount(values.salary),
            fixedAllowanceCents: amount(values.allowance),
            monthlySalaryCents: amount(values.monthlySalary),
            housingDeductionCents: amount(values.housingDeduction),
            otherDeductionCents: amount(values.otherDeduction),
            otRateCents: amount(values.otRate),
            dailyRateCents: amount(values.dailyRate),
            levyCents: amount(values.levy),
            weeklyHours: count(values.weeklyHours),
            workingDays: count(values.workingDays),
            industry: values.industry || null,
            sbReference: values.sbReference || null,
            housingProvided: values.housingProvided || null,
          },
          acceptChanges,
          confirmIdentity: values.confirmIdentity === 'yes',
          changeReason: values.changeReason ?? '',
          salaryTitle: t('ipaSalaryTerms'),
          salaryNotes: t('ipaSalaryHelp'),
        };
        try {
          const data = new FormData();
          data.set('companyId', companyId);
          data.set('file', file);
          data.set('payload', JSON.stringify(payload));
          // One atomic server write: nothing is saved if any step is rejected.
          await apiUpload('/api/hr/ipa/import', data);
          await onRefresh();
          toast.success(t('imported'));
          onPerson(existing.id);
          onClose();
        } catch (e) {
          toast.error((e as Error).message);
          throw e;
        }
      },
    };
    return (
      <RecordForm
        spec={review}
        onClose={onClose}
        saveLabel={t('confirmImport')}
        cancelLabel={t('cancel')}
        requiredLabel={t('required')}
        choiceLabels={choiceLabels()}
      />
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="hr-dialog sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t(mode === 'ipa' ? 'importIpa' : 'uploadDocument')}
          </DialogTitle>
          <DialogDescription>
            {t(mode === 'ipa' ? 'ipaUploadHelp' : 'documentHelp')}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            uploadMutation.mutate(undefined);
          }}
        >
          <div className="block space-y-2 text-sm">
            <span>{t('field.personId')}</span>
            <PersonCombobox
              label={t('field.personId')}
              value={pid}
              onChange={(id) => {
                setPid(id);
                setAid('');
                setLinkedRecordId('');
              }}
              disabled={
                !!sourceContext ||
                !!previousDocument ||
                uploadMutation.isPending
              }
              required
              options={personOptions}
              placeholder={t('personSearch')}
              emptyText={t('personSearchEmpty')}
              limitText={t('personSearchLimit')}
            />
          </div>
          {pid && (
            <div className="block space-y-2 text-sm">
              <span>{t('field.applicationId')}</span>
              <ChoiceField
                label={t('field.applicationId')}
                value={aid}
                disabled={!!previousDocument || uploadMutation.isPending}
                onChange={(id) => {
                  setAid(id);
                  setLinkedRecordId('');
                }}
                required
                options={[
                  {
                    value: '',
                    label:
                      mode === 'ipa' ? t('createNewCase') : t('choice.clear'),
                  },
                  ...applications
                    .filter(
                      (a) =>
                        a.personId === pid &&
                        // An IPA can only open or join a pre-issuance case.
                        (mode !== 'ipa' ||
                          [
                            'draft',
                            'submitted',
                            'ipa_approved',
                            'preparing',
                          ].includes(a.status))
                    )
                    .map((a) => ({
                      value: a.id,
                      label:
                        (a.reference || a.employerName) +
                        ' · ' +
                        t('status.' + a.type),
                    })),
                ]}
                labels={choiceLabels()}
              />
            </div>
          )}
          {mode === 'document' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="block space-y-2 text-sm">
                <span>{t('field.recordKind')}</span>
                <ChoiceField
                  label={t('field.recordKind')}
                  value={kind}
                  disabled={
                    !!sourceContext ||
                    !!previousDocument ||
                    uploadMutation.isPending
                  }
                  onChange={(value) => {
                    setKind(value);
                    setLinkedRecordId('');
                  }}
                  required
                  options={[
                    'passport',
                    'ipa_worker',
                    'ipa_employer',
                    'ipa_unknown',
                    'work_permit',
                    'education',
                    'certificate',
                    'insurance',
                    'security_bond',
                    'pcp',
                    'medical',
                    'mc',
                    'contract',
                    'onboard',
                    'application_receipt',
                    'payment_receipt',
                    'other',
                  ].map((k) => ({ value: k, label: t('document.' + k) }))}
                  labels={choiceLabels()}
                />
              </div>
              <label className="block space-y-2 text-sm">
                <span>{t('field.expiresOn')}</span>
                <Input
                  type="date"
                  value={expiresOn}
                  onChange={(e) => setExpiresOn(e.target.value)}
                />
              </label>
            </div>
          )}
          {mode === 'document' &&
            pid &&
            !sourceContext &&
            !previousDocument && (
              <div className="block space-y-2 text-sm">
                <span>{t('linkedRecords')}</span>
                <ChoiceField
                  label={t('linkedRecords')}
                  value={linkedRecordId}
                  onChange={setLinkedRecordId}
                  disabled={uploadMutation.isPending}
                  options={[
                    { value: '', label: t('choice.clear') },
                    ...records
                      .filter(
                        (record) =>
                          record.personId === pid &&
                          record.kind === kind &&
                          (!aid || record.applicationId === aid)
                      )
                      .map((record) => ({
                        value: record.id,
                        label:
                          record.title +
                          (record.endOn ? ' · ' + record.endOn : ''),
                      })),
                  ]}
                  labels={choiceLabels()}
                />
              </div>
            )}
          <label
            className={
              'flex cursor-pointer flex-col items-center gap-3 rounded-lg border border-dashed p-7 text-center ' +
              (dragging
                ? 'border-primary bg-accent'
                : 'border-primary/40 bg-accent/40')
            }
            onDragOver={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDragging(false);
              chooseFiles(Array.from(event.dataTransfer.files));
            }}
          >
            {uploadMutation.isPending ? (
              <Loader2 className="text-primary size-7 animate-spin" />
            ) : (
              <Upload className="text-primary size-7" />
            )}
            <span className="text-sm font-medium">
              {uploadMutation.isPending
                ? t('ipaDetecting')
                : file?.name || t(mode === 'ipa' ? 'ipaDropPdf' : 'chooseFile')}
            </span>
            <span className="text-muted-foreground text-xs">
              {mode === 'ipa' ? t('ipaAutoDetect') : t('fileTypes')}
            </span>
            <input
              className="sr-only"
              aria-label={t('chooseFile')}
              disabled={uploadMutation.isPending}
              type="file"
              accept={
                mode === 'ipa'
                  ? 'application/pdf'
                  : 'application/pdf,image/jpeg,image/png'
              }
              onChange={(event) => {
                chooseFiles(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
          </label>
          {fileError && (
            <p role="alert" className="text-destructive text-sm">
              {fileError}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={!file || uploadMutation.isPending}>
              {uploadMutation.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Upload />
              )}
              {t(mode === 'ipa' ? 'extractReview' : 'uploadDocument')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
