import {
  RECORD_KINDS,
  type HrApplication,
  type HrEmployment,
  type HrPerson,
  type HrRecord,
  type HrTask,
} from '@/config/hr/types';
import { localeNames, supportedLocales } from '@/config/locale';
import { hrTaskTitle } from '@/lib/hr-display';
import { type FormField } from '@/components/hr/record-form';

import type { CommonFormsModel } from './CommonForms';
import type { Context } from './form-context';
import {
  CASE_TRANSITIONS,
  cents,
  decimal,
  newField,
  optionalNumber,
  opts,
  parseDetails,
  t,
  today,
} from './helpers';

export function createPersonnelForms(ctx: Context & CommonFormsModel) {
  const {
    setForm,
    applications,
    run,
    setCompanyId,
    w,
    personId,
    pf,
    memberField,
    appField,
    siteOptions,
    setPayrollEdit,
    openForm,
    companyForm,
    companyEditForm,
  } = ctx;
  const personForm = (p?: HrPerson, initial: Record<string, string> = {}) =>
    openForm(
      p ? 'editPerson' : 'newPerson',
      [
        newField(
          'personnelCode',
          'personnelCode',
          'text',
          p?.personnelCode ?? ''
        ),
        newField(
          'fullName',
          'fullName',
          'text',
          p?.fullName ?? initial.fullName ?? '',
          true
        ),
        newField(
          'nationality',
          'nationality',
          'text',
          p?.nationality ?? initial.nationality ?? ''
        ),
        ...(w?.capabilities?.homeRegion
          ? [
              newField(
                'homeRegion',
                'homeRegion',
                'text',
                p?.homeRegion ?? initial.homeRegion ?? ''
              ),
            ]
          : []),
        newField('dob', 'dob', 'date', p?.dob ?? initial.dob ?? ''),
        {
          ...newField(
            'gender',
            'gender',
            'text',
            p?.gender ?? initial.gender ?? ''
          ),
          options: opts(['male', 'female', 'other']),
        },
        newField(
          'passportNumber',
          'passportNumber',
          'text',
          p?.passportNumber ?? initial.passportNumber ?? ''
        ),
        newField(
          'passportExpiry',
          'passportExpiry',
          'date',
          p?.passportExpiry ?? ''
        ),
        newField('fin', 'fin', 'text', p?.fin ?? initial.fin ?? ''),
        newField(
          'wpNumber',
          'wpNumber',
          'text',
          p?.wpNumber ?? initial.wpNumber ?? ''
        ),
        newField(
          'occupation',
          'occupation',
          'text',
          p?.occupation ?? initial.occupation ?? ''
        ),
        newField('phone', 'phone', 'tel', p?.phone ?? ''),
        newField('chineseName', 'chineseName', 'text', p?.chineseName ?? ''),
        ...(w?.capabilities?.payslipLocale
          ? [
              {
                ...newField(
                  'payslipLocale',
                  'payslipLocale',
                  'text',
                  p?.payslipLocale ?? 'auto'
                ),
                options: [
                  { value: 'auto', label: t('payslipLanguageAuto') },
                  ...supportedLocales.map((value) => ({
                    value,
                    label: localeNames[value],
                  })),
                ],
                required: true,
              },
            ]
          : []),
        newField('profileEmail', 'profileEmail', 'text', p?.profileEmail ?? ''),
        newField(
          'homeCountryAddress',
          'homeCountryAddress',
          'textarea',
          p?.homeCountryAddress ?? ''
        ),
        newField(
          'singaporeAddress',
          'singaporeAddress',
          'textarea',
          p?.singaporeAddress ?? ''
        ),
        newField(
          'emergencyContactName',
          'emergencyContactName',
          'text',
          p?.emergencyContactName ?? ''
        ),
        newField(
          'emergencyContactRelationship',
          'emergencyContactRelationship',
          'text',
          p?.emergencyContactRelationship ?? ''
        ),
        newField(
          'emergencyContactPhone',
          'emergencyContactPhone',
          'tel',
          p?.emergencyContactPhone ?? ''
        ),
        newField('fatherName', 'fatherName', 'text', p?.fatherName ?? ''),
        newField('motherName', 'motherName', 'text', p?.motherName ?? ''),
        newField('shoeSize', 'shoeSize', 'text', p?.shoeSize ?? ''),
        newField(
          'previousEmployer',
          'previousEmployer',
          'text',
          p?.previousEmployer ?? ''
        ),
        {
          ...newField('status', 'status', 'text', p?.status ?? 'prospect'),
          options: opts(['prospect', 'active', 'inactive']),
          required: true,
        },
        {
          ...newField('origin', 'origin', 'text', p?.origin ?? 'passport'),
          options: opts(['passport', 'ipa', 'manual']),
          required: true,
        },
      ],
      'person.save',
      p ? { id: p.id, version: p.version } : {},
      undefined,
      t('personHelp')
    );
  const applicationForm = (a?: HrApplication, pid = personId) =>
    openForm(
      a ? 'editApplication' : 'newApplication',
      [
        ...(!a ? [pf(pid)] : []),
        {
          ...newField('type', 'applicationType', 'text', a?.type ?? 'new'),
          options: opts(['new', 'renewal', 'appeal', 'change', 'cancellation']),
          required: true,
        },
        ...(!a
          ? [
              {
                ...newField('status', 'status', 'text', 'draft'),
                options: opts(['draft', 'ipa_approved']),
                required: true,
              },
            ]
          : []),
        newField(
          'employerName',
          'employerName',
          'text',
          a?.employerName ?? w?.company?.name ?? '',
          true
        ),
        newField(
          'employerUen',
          'employerUen',
          'text',
          a?.employerUen ?? w?.company?.uen ?? ''
        ),
        newField(
          'reference',
          'applicationReference',
          'text',
          a?.reference ?? ''
        ),
        newField(
          'mainContractor',
          'mainContractor',
          'text',
          a?.mainContractor ?? ''
        ),
        newField('arrivalOn', 'arrivalOn', 'date', a?.arrivalOn ?? ''),
        memberField(a?.assigneeUserId),
        newField('submittedOn', 'submittedOn', 'date', a?.submittedOn ?? ''),
        newField('ipaExpiry', 'ipaExpiry', 'date', a?.ipaExpiry ?? ''),
        newField('issuedOn', 'issuedOn', 'date', a?.issuedOn ?? ''),
        newField('permitExpiry', 'permitExpiry', 'date', a?.permitExpiry ?? ''),
        newField(
          'cardReceivedOn',
          'cardReceivedOn',
          'date',
          a?.cardReceivedOn ?? ''
        ),
        newField(
          'officialStatus',
          'officialStatus',
          'text',
          a?.officialStatus ?? ''
        ),
        newField(
          'officialCheckedAt',
          'officialCheckedAt',
          'date',
          a?.officialCheckedAt?.slice(0, 10) ?? ''
        ),
        {
          ...newField('notes', 'notes', 'textarea', a?.notes ?? ''),
          wide: true,
        },
      ],
      'application.save',
      a
        ? { id: a.id, version: a.version, personId: a.personId }
        : { origin: 'manual' },
      undefined,
      t('ipaPermitHelp')
    );
  const transitionForm = (a: HrApplication) => {
    const targets = CASE_TRANSITIONS[a.status] ?? [];
    // A stage date entered earlier is kept by the server; show it as the default.
    const stageDate = (
      {
        submitted: a.submittedOn,
        issued: a.issuedOn,
        card_received: a.cardReceivedOn,
      } as Record<string, string | null>
    )[targets[0] ?? ''];
    openForm(
      'updateStage',
      [
        {
          ...newField('status', 'stage', 'text', targets[0] ?? ''),
          options: opts(targets),
          required: true,
        },
        newField(
          'occurredOn',
          'occurredOn',
          'date',
          stageDate || today(),
          true
        ),
        ...(targets.includes('ipa_approved') && !a.ipaExpiry
          ? [newField('ipaExpiry', 'ipaExpiry', 'date')]
          : []),
        ...(targets.some((s) => ['issued', 'card_received'].includes(s))
          ? [
              newField(
                'permitExpiry',
                'permitExpiry',
                'date',
                a.permitExpiry ?? ''
              ),
            ]
          : []),
        { ...newField('reason', 'reason', 'textarea'), wide: true },
      ],
      'application.transition',
      { id: a.id, version: a.version },
      undefined,
      t('stageHelp')
    );
  };
  const taskForm = (r?: HrTask, pid = personId, aid = '') =>
    openForm(
      r ? 'editTask' : 'newTask',
      [
        ...(!r ? [pf(pid)] : []),
        appField(pid, r?.applicationId ?? aid),
        ...(!r?.onboardingProfileField
          ? [newField('title', 'taskTitle', 'text', r?.title ?? '', true)]
          : []),
        memberField(r?.assigneeUserId),
        newField('dueOn', 'dueOn', 'date', r?.dueOn ?? ''),
        {
          ...newField('status', 'status', 'text', r?.status ?? 'todo'),
          options: opts(
            r?.onboardingProfileField
              ? ['todo', 'doing', 'done']
              : ['todo', 'doing', 'done', 'not_applicable']
          ),
          required: true,
        },
        newField('occurredOn', 'occurredOn', 'date', today(), true),
        {
          ...newField('notes', 'notes', 'textarea', r?.notes ?? ''),
          wide: true,
        },
      ],
      'task.save',
      r ? { id: r.id, version: r.version, personId: r.personId } : {},
      undefined,
      r?.onboardingProfileField ? hrTaskTitle(r) : undefined
    );
  const workHistoryForm = (r?: HrRecord) => {
    const details = parseDetails(r?.detailsJson);
    openForm(
      r ? 'editWorkHistory' : 'newWorkHistory',
      [
        ...(!r ? [pf()] : []),
        newField('title', 'occupation', 'text', r?.title ?? '', true),
        // Legacy records can retain a missing employer; new records and records
        // that already have an employer must supply one, as on the server.
        newField(
          'issuer',
          'employerName',
          'text',
          r?.issuer ?? '',
          !r || !!r.issuer
        ),
        newField('startOn', 'startOn', 'date', r?.startOn ?? ''),
        newField('endOn', 'endOn', 'date', r?.endOn ?? ''),
        newField('detail', 'detail', 'textarea', String(details.notes ?? '')),
      ],
      'record.save',
      r
        ? { id: r.id, version: r.version, personId: r.personId }
        : { kind: 'work_history' },
      ({ detail, ...values }) => ({
        ...values,
        detailsJson: { ...details, notes: detail },
      })
    );
  };
  /** `renewing` opens a new record that replaces an expiring one. */
  const recordForm = (r?: HrRecord, renewing?: HrRecord) => {
    if (r?.kind === 'work_history') return workHistoryForm(r);
    const d = renewing
      ? { supersedesRecordId: renewing.id }
      : parseDetails(r?.detailsJson);
    const seed = r ?? renewing;
    // Declared IPA salary terms keep their structured fields editable after save.
    const salaryTerms = r?.kind === 'salary_terms';
    const termMoney = [
      ['allowance', 'fixedAllowanceCents'],
      ['monthlySalary', 'monthlySalaryCents'],
      ['housingDeduction', 'housingDeductionCents'],
      ['otherDeduction', 'otherDeductionCents'],
      ['otRate', 'otRateCents'],
      ['dailyRate', 'dailyRateCents'],
      ['levy', 'levyCents'],
    ] as const;
    const termValue = (key: string) =>
      // Records saved by the earlier IPA dialog used deductionsCents.
      d[key] ?? (key === 'otherDeductionCents' ? d.deductionsCents : undefined);
    const extraFields: FormField[] = salaryTerms
      ? [
          ...termMoney.map(([name, key]) =>
            newField(
              name,
              name,
              'number',
              termValue(key) == null ? '' : decimal(Number(termValue(key)))
            )
          ),
          ...(['weeklyHours', 'workingDays'] as const).map((name) =>
            newField(name, name, 'number', String(d[name] ?? ''))
          ),
          ...(['industry', 'sbReference'] as const).map((name) =>
            newField(name, name, 'text', String(d[name] ?? ''))
          ),
          {
            ...newField(
              'housingProvided',
              'housingProvided',
              'text',
              String(d.housingProvided ?? '')
            ),
            options: ['yes', 'no'].map((value) => ({
              value,
              label: t(value),
            })),
          },
        ]
      : [
          newField('school', 'school', 'text', String(d.school ?? '')),
          newField(
            'qualification',
            'qualification',
            'text',
            String(d.qualification ?? '')
          ),
          newField(
            'speciality',
            'speciality',
            'text',
            String(d.speciality ?? '')
          ),
          newField('location', 'location', 'text', String(d.location ?? '')),
        ];
    openForm(
      r ? 'editRecord' : renewing ? 'renewRecord' : 'newRecord',
      [
        ...(!seed ? [pf()] : []),
        {
          ...newField('kind', 'recordKind', 'text', seed?.kind ?? 'passport'),
          options: RECORD_KINDS.map((value) => ({
            value,
            label: t('record.' + value),
          })),
          required: true,
          disabled: !!renewing,
        },
        newField('title', 'title', 'text', seed?.title ?? '', true),
        newField('reference', 'reference', 'text', r?.reference ?? ''),
        newField('issuer', 'issuer', 'text', seed?.issuer ?? ''),
        newField('startOn', 'startOn', 'date', r?.startOn ?? ''),
        newField('endOn', 'endOn', 'date', r?.endOn ?? ''),
        newField('amount', 'amount', 'number', decimal(r?.amountCents)),
        appField(seed?.personId, seed?.applicationId),
        newField('detail', 'detail', 'textarea', String(d.notes ?? '')),
        ...extraFields,
      ],
      'record.save',
      r
        ? { id: r.id, version: r.version, personId: r.personId }
        : renewing
          ? { personId: renewing.personId, kind: renewing.kind }
          : {},
      (v) => {
        if (salaryTerms) {
          const { amount, detail, ...rest } = v;
          const own = new Set<string>([
            ...termMoney.map(([name]) => name),
            'weeklyHours',
            'workingDays',
            'industry',
            'sbReference',
            'housingProvided',
          ]);
          const amountCents = amount ? cents(amount) : null;
          return {
            ...Object.fromEntries(
              Object.entries(rest).filter(([k]) => !own.has(k))
            ),
            amountCents,
            detailsJson: {
              ...d,
              // Drop keys from the earlier IPA dialog once normalised below.
              salaryCents: undefined,
              deductionsCents: undefined,
              notes: detail,
              basicSalaryCents: amountCents,
              ...Object.fromEntries(
                termMoney.map(([name, key]) => [
                  key,
                  v[name] ? cents(v[name]) : null,
                ])
              ),
              weeklyHours: optionalNumber(v.weeklyHours),
              workingDays: optionalNumber(v.workingDays),
              industry: v.industry || null,
              sbReference: v.sbReference || null,
              housingProvided: v.housingProvided || null,
            },
          };
        }
        const {
          amount,
          detail,
          school,
          qualification,
          speciality,
          location,
          ...rest
        } = v;
        return {
          ...rest,
          amountCents: amount ? cents(amount) : null,
          detailsJson: {
            ...d,
            notes: detail,
            school,
            qualification,
            speciality,
            location,
          },
        };
      },
      renewing
        ? t('renewRecordHelp')
        : `${t('recordHelp')} ${t('recordWorkHistoryHelp')}`
    );
  };
  const employmentForm = (r?: HrEmployment) =>
    openForm(
      r ? 'editEmployment' : 'newEmployment',
      [
        ...(!r ? [pf()] : []),
        appField(r?.personId, r?.applicationId),
        newField(
          'employerName',
          'employerName',
          'text',
          r?.employerName ?? w?.company?.name ?? '',
          true
        ),
        newField('jobTitle', 'occupation', 'text', r?.jobTitle ?? ''),
        newField(
          'startOn',
          'employmentStart',
          'date',
          r?.startOn ?? today(),
          true
        ),
        newField(
          'confirmationOn',
          'employmentConfirmation',
          'date',
          r?.confirmationOn ?? ''
        ),
        newField('endOn', 'employmentEnd', 'date', r?.endOn ?? ''),
        {
          ...newField('status', 'status', 'text', r?.status ?? 'active'),
          options: opts(['planned', 'active', 'ended']),
          required: true,
        },
        newField('notes', 'notes', 'textarea', r?.notes ?? ''),
      ],
      'employment.save',
      r ? { id: r.id, version: r.version, personId: r.personId } : {}
    );
  return {
    personForm,
    applicationForm,
    transitionForm,
    taskForm,
    recordForm,
    workHistoryForm,
    employmentForm,
  };
}
export type PersonnelFormsModel = ReturnType<typeof createPersonnelForms>;
