import { useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  LeaveManagementConfiguration,
  LeavePolicyDefinition,
  LeaveType,
  LeaveUnit,
  LeaveVersioned,
} from '@/config/hr/leave-management';
import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  buildFunding,
  fundingDraft,
  FundingEditor,
} from '../leave-entitlements/funding-editor';
import { t } from '../workspace/helpers';
import {
  ErrorNotice,
  Field,
  lt,
  panelClass,
  selectClass,
  Toggle,
} from './common';
import {
  PolicyEligibilityEditor,
  unrestrictedEligibility,
} from './policy-eligibility-editor';
import { type SaveManagement } from './use-leave-management';

type PolicyVersion = LeaveVersioned<LeavePolicyDefinition>;
export function PolicyDraft({
  record,
  configuration,
  busy,
  save,
  close,
}: {
  record?: PolicyVersion;
  configuration: LeaveManagementConfiguration;
  busy: boolean;
  save: SaveManagement;
  close: () => void;
}) {
  const definition = record?.definition;
  // A new unpaid policy normally has no granted balance. Suggest allowing it
  // to be requested, while preserving both existing policies and an explicit
  // administrator choice when the type is subsequently changed.
  const balanceChoiceTouched = useRef(false);
  const [unlimited, setUnlimited] = useState(
    definition?.quotaMode === 'unlimited'
  );
  const [funding, setFunding] = useState(() =>
    fundingDraft(definition?.funding)
  );
  const [workWeek, setWorkWeek] = useState(
    definition?.workWeek || [1, 2, 3, 4, 5]
  );
  const [units, setUnits] = useState<LeaveUnit[]>(
    definition?.allowedUnits || ['day']
  );
  const [rosterMode, setRosterMode] = useState(
    definition?.calculation?.mode === 'roster'
  );
  const [rosterHoliday, setRosterHoliday] = useState<'include' | 'exclude'>(
    definition?.calculation?.publicHolidays ?? 'exclude'
  );
  const [rosterHalf, setRosterHalf] = useState<'disabled' | 'paid_minutes'>(
    definition?.calculation?.halfDay ?? 'disabled'
  );
  const [rosterYear, setRosterYear] = useState<
    '' | 'natural_date' | 'business_date'
  >(definition?.calculation?.yearAttribution ?? '');
  const [error, setError] = useState('');
  const [proofRequired, setProofRequired] = useState(
    definition?.medicalEvidence?.requiredBeforeFinalApproval ?? false
  );
  const [proofDueDays, setProofDueDays] = useState(
    definition?.medicalEvidence?.dueDaysAfterStart?.toString() ?? ''
  );
  const [eligibilityEnabled, setEligibilityEnabled] = useState(
    !!definition?.eligibility
  );
  const [eligibility, setEligibility] = useState(() =>
    structuredClone(definition?.eligibility || unrestrictedEligibility())
  );
  const [annualGrantStrategy, setAnnualGrantStrategy] = useState<
    NonNullable<LeavePolicyDefinition['annualGrantStrategy']>
  >(
    definition?.annualGrantStrategy ||
      (definition?.entitlementMode === 'annual'
        ? 'legacy_unrestricted'
        : 'full_year_coverage')
  );
  const [nameTranslations, setNameTranslations] = useState<
    Partial<Record<AppLocale, string>>
  >(definition?.nameTranslations || {});
  const form = useForm({
    defaultValues: {
      code: definition?.code || '',
      name: definition?.name || '',
      leaveType: definition?.leaveType || ('annual' as LeaveType),
      dailyMinutes: String(definition?.dailyMinutes ?? 480),
      dayStartTime: definition?.dayStartTime || '09:00',
      entitlementMode:
        definition?.entitlementMode ||
        ('manual' as LeavePolicyDefinition['entitlementMode']),
      annualGrantMinutes: String(definition?.annualGrantMinutes ?? 0),
      monthlyAccrualMinutes: String(definition?.monthlyAccrualMinutes ?? 0),
      allowNegative: definition?.allowNegative || false,
    },
    validators: {
      onSubmit: z.object({
        code: z
          .string()
          .trim()
          .regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/, lt('policyCodeHelp')),
        name: z.string().trim().min(1, lt('required')).max(100),
        leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']),
        dailyMinutes: z.string().min(1),
        dayStartTime: z.string().regex(/^\d{2}:\d{2}$/),
        entitlementMode: z.enum(['manual', 'annual', 'monthly']),
        annualGrantMinutes: z.string(),
        monthlyAccrualMinutes: z.string(),
        allowNegative: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      const dailyMinutes = Number(value.dailyMinutes),
        annualGrantMinutes =
          !funding.enabled && value.entitlementMode === 'annual'
            ? Number(value.annualGrantMinutes)
            : 0,
        monthlyAccrualMinutes =
          !funding.enabled && value.entitlementMode === 'monthly'
            ? Number(value.monthlyAccrualMinutes)
            : 0;
      const [hour, minute] = value.dayStartTime.split(':').map(Number);
      if (
        !workWeek.length ||
        !units.length ||
        !Number.isInteger(dailyMinutes) ||
        dailyMinutes < 2 ||
        (units.includes('half_day') && dailyMinutes % 2 !== 0) ||
        (funding.enabled &&
          funding.unit === 'day' &&
          units.includes('hours')) ||
        (rosterMode && funding.enabled && funding.unit !== 'minute') ||
        hour * 60 + minute + dailyMinutes > 1440 ||
        !Number.isInteger(annualGrantMinutes) ||
        annualGrantMinutes < 0 ||
        annualGrantMinutes > 527040 ||
        !Number.isInteger(monthlyAccrualMinutes) ||
        monthlyAccrualMinutes < 0 ||
        monthlyAccrualMinutes > 43920 ||
        (value.leaveType === 'sick' &&
          proofRequired &&
          proofDueDays !== '' &&
          (!/^\d+$/.test(proofDueDays) || Number(proofDueDays) > 365))
      ) {
        setError(lt('policyInvalid'));
        return;
      }
      try {
        await save({
          action: 'policy.save',
          data: {
            ...(record ? { id: record.id, version: record.version } : {}),
            definition: {
              ...(rosterMode
                ? {
                    calculation: {
                      mode: 'roster' as const,
                      publicHolidays: rosterHoliday,
                      breaks: 'exclude' as const,
                      restDays: 'exclude' as const,
                      halfDay: rosterHalf,
                      yearAttribution: rosterYear || null,
                    },
                  }
                : definition?.calculation
                  ? { calculation: null }
                  : {}),
              code: value.code.trim(),
              name: value.name.trim(),
              ...(eligibilityEnabled ? { eligibility } : {}),
              ...(value.entitlementMode === 'annual' && !funding.enabled
                ? { annualGrantStrategy }
                : {}),
              nameTranslations: Object.fromEntries(
                Object.entries(nameTranslations)
                  .map(([key, text]) => [key, text?.trim()])
                  .filter(([, text]) => text)
              ),
              leaveType: value.leaveType,
              ...(unlimited ? { quotaMode: 'unlimited' as const } : {}),
              ...(value.leaveType === 'sick' && proofRequired
                ? {
                    medicalEvidence: {
                      requiredBeforeFinalApproval: true,
                      ...(proofDueDays !== ''
                        ? { dueDaysAfterStart: Number(proofDueDays) }
                        : {}),
                    },
                  }
                : {}),
              dailyMinutes,
              dayStartTime: value.dayStartTime,
              entitlementMode: value.entitlementMode,
              annualGrantMinutes,
              monthlyAccrualMinutes,
              allowNegative:
                funding.enabled || unlimited ? false : value.allowNegative,
              funding: unlimited
                ? undefined
                : buildFunding(funding, value.entitlementMode),
              workWeek: [...workWeek].sort((a, b) => a - b),
              allowedUnits: units,
            },
          },
        });
        close();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : lt('required'));
      }
    },
  });
  return (
    <form
      className={panelClass}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex flex-wrap justify-between gap-3">
        <h3 className="text-lg font-semibold">
          {record?.status === 'published'
            ? lt('copyDraft')
            : record
              ? lt('edit')
              : lt('newPolicy')}
        </h3>
        <Button type="button" variant="ghost" disabled={busy} onClick={close}>
          {lt('close')}
        </Button>
      </div>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('readOnlyVersion')}
      </p>
      <fieldset disabled={busy} className="space-y-5">
        <PolicyEligibilityEditor
          configuration={configuration}
          enabled={eligibilityEnabled}
          setEnabled={setEligibilityEnabled}
          value={eligibility}
          onChange={setEligibility}
        />
        <details className="rounded-lg border p-4">
          <summary className="cursor-pointer font-medium">
            {lt('policyNameTranslations')}
          </summary>
          <p className="text-muted-foreground mt-2 text-sm">
            {lt('policyNameTranslationsHint')}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {supportedLocales.map((locale) => (
              <Field key={locale} label={localeNames[locale]}>
                <Input
                  maxLength={100}
                  value={nameTranslations[locale] || ''}
                  onChange={(event) =>
                    setNameTranslations((previous) => ({
                      ...previous,
                      [locale]: event.target.value,
                    }))
                  }
                />
              </Field>
            ))}
          </div>
        </details>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <form.Field name="name">
            {(field) => <TextField field={field} label={lt('name')} required />}
          </form.Field>
          <form.Field name="code">
            {(field) => (
              <TextField
                field={field}
                label={lt('code')}
                required
                disabled={!!record}
              />
            )}
          </form.Field>
          <form.Field name="leaveType">
            {(field) => (
              <Field label={t('leave.typeLabel')}>
                <select
                  className={selectClass}
                  disabled={!!record && unlimited}
                  value={field.state.value}
                  onChange={(event) => {
                    const next = event.target.value as LeaveType;
                    field.handleChange(next);
                    if (next !== 'unpaid') setUnlimited(false);
                    if (!record && !balanceChoiceTouched.current) {
                      const unbounded = next === 'unpaid';
                      setUnlimited(unbounded);
                      if (unbounded) {
                        form.setFieldValue('entitlementMode', 'manual');
                        form.setFieldValue('annualGrantMinutes', '0');
                        form.setFieldValue('monthlyAccrualMinutes', '0');
                        setFunding((current) => ({
                          ...current,
                          enabled: false,
                        }));
                      }
                      form.setFieldValue('allowNegative', false);
                    }
                  }}
                >
                  {(['annual', 'sick', 'unpaid', 'other'] as const).map(
                    (type) => (
                      <option key={type} value={type}>
                        {t('leave.type.' + type)}
                      </option>
                    )
                  )}
                </select>
              </Field>
            )}
          </form.Field>
          <form.Field name="dailyMinutes">
            {(field) => (
              <Field label={lt('dailyMinutes')} hint={lt('dailyMinutesHint')}>
                <Input
                  type="number"
                  min={2}
                  max={1440}
                  step={1}
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                  required
                />
              </Field>
            )}
          </form.Field>
          <form.Field name="dayStartTime">
            {(field) => (
              <TextField
                field={field}
                label={lt('dayStartTime')}
                type="time"
                required
              />
            )}
          </form.Field>
          <form.Field name="entitlementMode">
            {(field) => (
              <Field label={lt('grantMode')} hint={lt('grantModeHelp')}>
                <select
                  className={selectClass}
                  disabled={!!definition?.funding || unlimited}
                  value={field.state.value}
                  onChange={(event) => {
                    const mode = event.target
                      .value as LeavePolicyDefinition['entitlementMode'];
                    field.handleChange(mode);
                    if (mode !== 'annual')
                      form.setFieldValue('annualGrantMinutes', '0');
                    if (mode !== 'monthly')
                      form.setFieldValue('monthlyAccrualMinutes', '0');
                  }}
                >
                  {(['manual', 'annual', 'monthly'] as const).map((mode) => (
                    <option key={mode} value={mode}>
                      {lt('grant.' + mode)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </form.Field>
        </div>
        <form.Subscribe selector={(state) => state.values.leaveType}>
          {(leaveType) =>
            leaveType === 'unpaid' && (
              <div className="space-y-1">
                <Toggle
                  label={lt('unlimitedQuota')}
                  checked={unlimited}
                  disabled={!!record}
                  onChange={(value) => {
                    balanceChoiceTouched.current = true;
                    setUnlimited(value);
                    if (value) {
                      form.setFieldValue('entitlementMode', 'manual');
                      form.setFieldValue('annualGrantMinutes', '0');
                      form.setFieldValue('monthlyAccrualMinutes', '0');
                      form.setFieldValue('allowNegative', false);
                      setFunding((current) => ({ ...current, enabled: false }));
                    }
                  }}
                />
                <p className="text-muted-foreground text-xs">
                  {lt('unlimitedQuotaHelp')}
                </p>
              </div>
            )
          }
        </form.Subscribe>
        <p className="text-muted-foreground text-xs leading-5">
          {lt('dayIntervalHelp')}
        </p>
        {!unlimited && (
          <form.Subscribe selector={(state) => state.values.entitlementMode}>
            {(mode) => (
              <FundingEditor
                value={funding}
                onChange={(v) => {
                  setFunding(v);
                  if (v.enabled && v.unit === 'day')
                    setUnits(units.filter((u) => u !== 'hours'));
                }}
                mode={mode}
                locked={!!record}
              />
            )}
          </form.Subscribe>
        )}
        {!funding.enabled && !unlimited && (
          <form.Subscribe selector={(state) => state.values.entitlementMode}>
            {(mode) =>
              mode === 'annual' ? (
                <form.Field name="annualGrantMinutes">
                  {(field) => (
                    <Field label={lt('annualMinutes')}>
                      <Input
                        type="number"
                        min={0}
                        max={527040}
                        step={1}
                        value={field.state.value}
                        onChange={(event) =>
                          field.handleChange(event.target.value)
                        }
                        required
                      />
                    </Field>
                  )}
                </form.Field>
              ) : mode === 'monthly' ? (
                <form.Field name="monthlyAccrualMinutes">
                  {(field) => (
                    <Field label={lt('monthlyMinutes')}>
                      <Input
                        type="number"
                        min={0}
                        max={43920}
                        step={1}
                        value={field.state.value}
                        onChange={(event) =>
                          field.handleChange(event.target.value)
                        }
                        required
                      />
                    </Field>
                  )}
                </form.Field>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {lt('manualGrantHelp')}
                </p>
              )
            }
          </form.Subscribe>
        )}
        {!funding.enabled && !unlimited && (
          <form.Subscribe selector={(state) => state.values.entitlementMode}>
            {(mode) =>
              mode === 'annual' && (
                <Field
                  label={lt('annualGrantStrategy')}
                  hint={lt(
                    annualGrantStrategy === 'full_year_coverage'
                      ? 'annualFullCoverageHint'
                      : 'annualLegacyHint'
                  )}
                >
                  <select
                    className={selectClass}
                    value={annualGrantStrategy}
                    onChange={(e) =>
                      setAnnualGrantStrategy(
                        e.target.value as typeof annualGrantStrategy
                      )
                    }
                  >
                    <option value="full_year_coverage">
                      {lt('annualFullCoverage')}
                    </option>
                    <option value="legacy_unrestricted">
                      {lt('annualLegacyUnrestricted')}
                    </option>
                  </select>
                </Field>
              )
            }
          </form.Subscribe>
        )}
        <fieldset>
          <legend className="mb-3 text-sm font-medium">
            {lt('calculationMode')}
          </legend>
          <Toggle
            label={lt('rosterMode')}
            checked={rosterMode}
            onChange={(enabled) => {
              setRosterMode(enabled);
              if (enabled)
                setUnits((current) => {
                  const compatible = current.filter(
                    (unit) =>
                      unit !== 'hours' &&
                      (unit !== 'half_day' || rosterHalf === 'paid_minutes')
                  );
                  return compatible.length ? compatible : ['day'];
                });
            }}
          />
          {rosterMode && (
            <div className="mt-3 space-y-3 rounded-lg border p-4">
              <p className="text-muted-foreground text-sm">
                {lt(
                  configuration.rosterPolicyPublishTestOnly
                    ? 'rosterSetting.testOnly'
                    : 'rosterModeHelp'
                )}
              </p>
              <Field label={lt('rosterHoliday')}>
                <select
                  className={selectClass}
                  value={rosterHoliday}
                  onChange={(e) =>
                    setRosterHoliday(e.target.value as typeof rosterHoliday)
                  }
                >
                  <option value="exclude">{lt('rosterHolidayExclude')}</option>
                  <option value="include">{lt('rosterHolidayInclude')}</option>
                </select>
              </Field>
              <Field label={lt('rosterHalfDay')}>
                <select
                  className={selectClass}
                  value={rosterHalf}
                  onChange={(e) => {
                    const half = e.target.value as typeof rosterHalf;
                    setRosterHalf(half);
                    if (half === 'disabled')
                      setUnits((current) => {
                        const compatible = current.filter(
                          (unit) => unit !== 'half_day'
                        );
                        return compatible.length ? compatible : ['day'];
                      });
                  }}
                >
                  <option value="disabled">{lt('rosterHalfDisabled')}</option>
                  <option value="paid_minutes">
                    {lt('rosterHalfPaidMinutes')}
                  </option>
                </select>
              </Field>
              <Field label={lt('rosterYear')}>
                <select
                  className={selectClass}
                  value={rosterYear}
                  onChange={(e) =>
                    setRosterYear(e.target.value as typeof rosterYear)
                  }
                >
                  <option value="">{lt('rosterYearUnselected')}</option>
                  <option value="natural_date">
                    {lt('rosterYearNatural')}
                  </option>
                  <option value="business_date">
                    {lt('rosterYearBusiness')}
                  </option>
                </select>
              </Field>
              <p className="text-muted-foreground text-xs">
                {lt(
                  configuration.rosterYearCandidateTestOnly
                    ? 'rosterSetting.testOnly'
                    : 'rosterYearHelp'
                )}
              </p>
              <p className="text-muted-foreground text-xs">
                {lt('rosterRulesHelp')}
              </p>
            </div>
          )}
        </fieldset>
        {!rosterMode && (
          <fieldset>
            <legend className="mb-3 text-sm font-medium">
              {lt('workWeek')}
            </legend>
            <div className="flex flex-wrap gap-4">
              {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                <Toggle
                  key={day}
                  label={lt('weekday.' + (day % 7))}
                  checked={workWeek.includes(day)}
                  onChange={(checked) =>
                    setWorkWeek(
                      checked
                        ? [...workWeek, day]
                        : workWeek.filter((value) => value !== day)
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
        )}
        <form.Subscribe selector={(state) => state.values.leaveType}>
          {(leaveType) =>
            leaveType === 'sick' && (
              <div className="space-y-3 rounded-lg border p-4">
                <Toggle
                  label={lt('proofRequired')}
                  checked={proofRequired}
                  onChange={setProofRequired}
                />
                <p className="text-muted-foreground text-xs">
                  {lt('proofRequiredHelp')}
                </p>
                {proofRequired && (
                  <Field
                    label={lt('proofDueDays')}
                    hint={lt('proofDueDaysHelp')}
                  >
                    <Input
                      type="number"
                      min={0}
                      max={365}
                      step={1}
                      value={proofDueDays}
                      onChange={(event) => setProofDueDays(event.target.value)}
                    />
                  </Field>
                )}
              </div>
            )
          }
        </form.Subscribe>
        <fieldset>
          <legend className="mb-3 text-sm font-medium">{lt('units')}</legend>
          <div className="flex flex-wrap gap-4">
            {(['day', 'half_day', 'hours'] as const)
              .filter(
                (unit) =>
                  !(
                    rosterMode &&
                    (unit === 'hours' ||
                      (unit === 'half_day' && rosterHalf === 'disabled'))
                  ) &&
                  !(
                    funding.enabled &&
                    funding.unit === 'day' &&
                    unit === 'hours'
                  )
              )
              .map((unit) => (
                <Toggle
                  key={unit}
                  label={lt('unit.' + unit)}
                  checked={units.includes(unit)}
                  onChange={(checked) =>
                    setUnits(
                      checked
                        ? [...units, unit]
                        : units.filter((value) => value !== unit)
                    )
                  }
                />
              ))}
          </div>
        </fieldset>
        {!funding.enabled && !unlimited && (
          <form.Field name="allowNegative">
            {(field) => (
              <Toggle
                label={lt('allowNegative')}
                checked={field.state.value}
                onChange={(value) => {
                  balanceChoiceTouched.current = true;
                  field.handleChange(value);
                }}
              />
            )}
          </form.Field>
        )}
      </fieldset>
      <ErrorNotice error={error} />
      <Button type="submit" disabled={busy}>
        {lt('saveDraft')}
      </Button>
    </form>
  );
}
