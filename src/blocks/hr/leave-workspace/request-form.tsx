import { useEffect, useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';

import {
  leaveHalfLabelKey,
  type LeaveApplicationInput,
  type LeaveManagementConfiguration,
  type LeavePreview,
  type LeaveType,
  type LeaveUnit,
} from '@/config/hr/leave-management';
import { apiGet } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { LeaveDayExplanations } from '../holiday-observances/day-explanation';
import { confirmedManagedLeaveFields } from '../holiday-observances/leave-preview';
import { FundingSummary } from '../leave-entitlements/common';
import { t, today } from '../workspace/helpers';
import { leavePreviewAccountingKey } from './accounting-copy';
import { ApprovalStages } from './approval-stages';
import type { LeaveCapabilities } from './capabilities';
import {
  ErrorNotice,
  Field,
  lt,
  Minutes,
  panelClass,
  selectClass,
} from './common';
import { leaveEligibilityBlockerKey } from './eligibility-blocker';
import { canContinueEmploymentWarning } from './employment-warning';
import {
  fixedLeavePolicyCompatible,
  fixedLeavePreviewCompatible,
} from './preview-mode';
import type { LeaveWrite } from './request-card';
import { RosterPreviewDetails } from './roster-display';
import { rosterDisplay } from './roster-display-model';
import { unsupportedLeaveText } from './unsupported-format';
import { managementUrl } from './use-leave-management';
import { LeaveYearBreakdown } from './year-breakdown';

interface Values {
  policyId: string;
  leaveType: LeaveType;
  unit: LeaveUnit;
  startOn: string;
  endOn: string;
  halfDay: 'am' | 'pm';
  startTime: string;
  endTime: string;
  reason: string;
}

export function RequestForm({
  companyId,
  configuration,
  capability,
  busy,
  submit,
}: {
  companyId: string;
  configuration: LeaveManagementConfiguration;
  capability: LeaveCapabilities;
  busy: boolean;
  submit: (command: LeaveWrite) => Promise<unknown>;
}) {
  const currentPolicies = configuration.policies.filter(
    (policy) => policy.status === 'published' && policy.isCurrent
  );
  const selectable = (policy: (typeof currentPolicies)[number]) =>
    fixedLeavePolicyCompatible(policy.definition) ||
    (policy.definition.calculation?.mode === 'roster' &&
      capability.selectedFormat === 'roster-v2' &&
      capability.roster.submit &&
      capability.rosterPolicyIds.includes(policy.id));
  const unsupportedPolicy = currentPolicies.some(
    (policy) => !selectable(policy)
  );
  const policies = currentPolicies.filter(selectable);
  const previewKey = (data: LeaveApplicationInput) =>
    JSON.stringify([companyId, data, capability]);
  const policyUnits = (
    policy: (typeof currentPolicies)[number] | undefined
  ): LeaveUnit[] => {
    if (!policy) return [];
    return policy.definition.calculation?.mode === 'roster'
      ? policy.definition.allowedUnits.filter(
          (unit) =>
            unit === 'day' ||
            (unit === 'half_day' &&
              policy.definition.calculation?.halfDay === 'paid_minutes')
        )
      : policy.definition.allowedUnits;
  };
  const [error, setError] = useState('');
  const [legacyAssessment, setLegacyAssessment] = useState<{
    fingerprint: string;
    status: 'pending' | 'clear' | 'warning' | 'unavailable';
  }>({ fingerprint: '', status: 'pending' });
  const [ackFingerprint, setAckFingerprint] = useState('');
  const key = useRef({ fingerprint: '', value: '' });
  function input(values: Values): LeaveApplicationInput {
    const policy = policies.find((item) => item.id === values.policyId);
    return {
      leaveType: policy?.definition.leaveType || values.leaveType,
      startOn: values.startOn,
      endOn: values.unit === 'day' ? values.endOn : values.startOn,
      ...(configuration.managed
        ? {
            policyId: values.policyId,
            unit: values.unit,
            ...(values.unit === 'half_day' ? { halfDay: values.halfDay } : {}),
            ...(values.unit === 'hours'
              ? { startTime: values.startTime, endTime: values.endTime }
              : {}),
          }
        : {}),
    };
  }
  const preview = useMutation({
    mutationFn: async (data: LeaveApplicationInput) => {
      const params = Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k, String(v)])
      );
      const rosterPolicy =
        policies.find((p) => p.id === data.policyId)?.definition.calculation
          ?.mode === 'roster';
      const result = await apiGet<LeavePreview>(
        managementUrl(companyId, 'preview', params),
        rosterPolicy
          ? {
              headers: {
                'X-WorkPass-Leave-Format': 'roster-v2',
                'X-WorkPass-Leave-Year-Breakdown': 'v1',
              },
            }
          : undefined
      );
      if (
        rosterPolicy
          ? !rosterDisplay(result, capability, 'roster', data.policyId || '')
          : !fixedLeavePreviewCompatible(result)
      )
        throw new Error(unsupportedLeaveText());
      return { fingerprint: previewKey(data), result };
    },
  });
  const form = useForm({
    defaultValues: {
      policyId: policies[0]?.id || '',
      leaveType: 'annual' as LeaveType,
      unit: (policyUnits(policies[0])[0] || 'day') as LeaveUnit,
      startOn: today(),
      endOn: today(),
      halfDay: 'am' as const,
      startTime: policies[0]?.definition.dayStartTime || '09:00',
      endTime: '12:00',
      reason: '',
    } as Values,
    validators: {
      onSubmit: z.object({
        policyId: z.string(),
        leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']),
        unit: z.enum(['day', 'half_day', 'hours']),
        startOn: z.string().min(1),
        endOn: z.string().min(1),
        halfDay: z.enum(['am', 'pm']),
        startTime: z.string(),
        endTime: z.string(),
        reason: z.string().trim().min(1, lt('required')).max(1000),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      const data = input(value);
      if (
        configuration.managed &&
        !policies.some(
          (policy) =>
            policy.id === value.policyId &&
            policyUnits(policy).includes(value.unit)
        )
      ) {
        setError(unsupportedLeaveText());
        return;
      }
      if (
        configuration.managed &&
        (preview.isPending ||
          !!preview.error ||
          preview.data?.fingerprint !== previewKey(data) ||
          !preview.data.result.managed ||
          !preview.data.result.canSubmit ||
          !preview.data.result.previewFingerprint)
      ) {
        setError(lt('previewRequired'));
        return;
      }
      const fingerprintForWarning = JSON.stringify([companyId, data]);
      const warning = configuration.managed
        ? preview.data?.result.employmentEndConflict
        : legacyAssessment.status === 'warning';
      if (
        (!configuration.managed &&
          (legacyAssessment.fingerprint !== fingerprintForWarning ||
            !canContinueEmploymentWarning(legacyAssessment.status, true))) ||
        (warning &&
          !canContinueEmploymentWarning(
            'warning',
            ackFingerprint === fingerprintForWarning
          ))
      ) {
        setError(lt('employmentWarningConfirmRequired'));
        return;
      }
      const confirmedFields = configuration.managed
        ? confirmedManagedLeaveFields(preview.data!.result)
        : {};
      const fingerprint = JSON.stringify({
        ...data,
        ...confirmedFields,
        ...(preview.data?.result.funding
          ? { fundingFingerprint: preview.data.result.funding.fingerprint }
          : {}),
        reason: value.reason.trim(),
      });
      if (key.current.fingerprint !== fingerprint)
        key.current = { fingerprint, value: crypto.randomUUID() };
      try {
        await submit({
          action: 'submit',
          ...(policies.find((p) => p.id === data.policyId)?.definition
            .calculation?.mode === 'roster'
            ? { format: 'roster-v2' as const }
            : {}),
          data: {
            ...data,
            ...confirmedFields,
            ...(preview.data?.result.funding
              ? { fundingFingerprint: preview.data.result.funding.fingerprint }
              : {}),
            reason: value.reason.trim(),
            idempotencyKey: key.current.value,
          },
        });
        form.setFieldValue('reason', '');
        key.current = { fingerprint: '', value: '' };
        preview.reset();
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
      <h2 className="text-xl font-semibold">{t('leave.new')}</h2>
      {unsupportedPolicy && (
        <p role="status" className="text-muted-foreground text-sm">
          {unsupportedLeaveText()}
        </p>
      )}
      {!configuration.managed && (
        <p className="text-muted-foreground text-sm leading-6">
          {lt('legacy')}
        </p>
      )}
      <fieldset className="space-y-4" disabled={busy}>
        {configuration.managed && (
          <form.Subscribe selector={(state) => state.values.policyId}>
            {(policyId) =>
              !!policies.find((policy) => policy.id === policyId)?.availability
                ?.reasons.length && (
                <p role="status" className="text-muted-foreground text-sm">
                  {lt('eligibilityAsOfHint')}
                </p>
              )
            }
          </form.Subscribe>
        )}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {configuration.managed ? (
            <form.Field name="policyId">
              {(field) => (
                <Field label={lt('policy')}>
                  <select
                    className={selectClass}
                    value={field.state.value}
                    required
                    onChange={(event) => {
                      field.handleChange(event.target.value);
                      const policy = policies.find(
                        (p) => p.id === event.target.value
                      );
                      form.setFieldValue(
                        'unit',
                        policyUnits(policy)[0] || 'day'
                      );
                      form.setFieldValue(
                        'startTime',
                        policy?.definition.dayStartTime || '09:00'
                      );
                    }}
                  >
                    {!policies.length && (
                      <option value="">{lt('selectPolicy')}</option>
                    )}
                    {policies.map((policy) => (
                      <option key={policy.id} value={policy.id}>
                        {configuredText(
                          policy.definition.name,
                          policy.definition.nameTranslations,
                          getLocale()
                        )}{' '}
                        · v{policy.revision}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </form.Field>
          ) : (
            <form.Field name="leaveType">
              {(field) => (
                <Field label={t('leave.typeLabel')}>
                  <select
                    className={selectClass}
                    value={field.state.value}
                    onChange={(event) =>
                      field.handleChange(event.target.value as LeaveType)
                    }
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
          )}
          <form.Field name="startOn">
            {(field) => (
              <TextField
                field={field}
                label={t('leave.start')}
                type="date"
                required
              />
            )}
          </form.Field>
          <form.Subscribe selector={(state) => state.values}>
            {(values) =>
              values.unit === 'day' ? (
                <form.Field name="endOn">
                  {(field) => (
                    <Field label={t('leave.end')}>
                      <Input
                        type="date"
                        min={values.startOn}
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
                <p className="text-muted-foreground self-end py-2 text-sm">
                  {lt('partialSingleDay')}
                </p>
              )
            }
          </form.Subscribe>
          {configuration.managed && (
            <form.Subscribe selector={(state) => state.values.policyId}>
              {(policyId) => (
                <form.Field name="unit">
                  {(field) => (
                    <Field label={lt('unit')}>
                      <select
                        className={selectClass}
                        value={field.state.value}
                        onChange={(event) =>
                          field.handleChange(event.target.value as LeaveUnit)
                        }
                      >
                        {policyUnits(
                          policies.find((policy) => policy.id === policyId)
                        ).map((unit) => (
                          <option key={unit} value={unit}>
                            {lt('unit.' + unit)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                </form.Field>
              )}
            </form.Subscribe>
          )}
          <form.Subscribe
            selector={(state) => ({
              unit: state.values.unit,
              policyId: state.values.policyId,
            })}
          >
            {({ unit, policyId }) => {
              const mode = policies.find((policy) => policy.id === policyId)
                ?.definition.calculation?.mode;
              return unit === 'half_day' ? (
                <form.Field name="halfDay">
                  {(field) => (
                    <Field label={lt('halfDay')}>
                      <select
                        className={selectClass}
                        value={field.state.value}
                        onChange={(event) =>
                          field.handleChange(event.target.value as 'am' | 'pm')
                        }
                      >
                        <option value="am">
                          {lt(leaveHalfLabelKey(mode, 'am'))}
                        </option>
                        <option value="pm">
                          {lt(leaveHalfLabelKey(mode, 'pm'))}
                        </option>
                      </select>
                    </Field>
                  )}
                </form.Field>
              ) : unit === 'hours' ? (
                <>
                  <form.Field name="startTime">
                    {(field) => (
                      <TextField
                        field={field}
                        label={lt('startTime')}
                        type="time"
                        required
                      />
                    )}
                  </form.Field>
                  <form.Field name="endTime">
                    {(field) => (
                      <Field label={lt('endTime')}>
                        <Input
                          type="time"
                          value={
                            field.state.value === '24:00'
                              ? ''
                              : field.state.value
                          }
                          onChange={(event) =>
                            field.handleChange(event.target.value)
                          }
                          onBlur={field.handleBlur}
                          required={field.state.value !== '24:00'}
                        />
                        <Button
                          type="button"
                          variant={
                            field.state.value === '24:00'
                              ? 'secondary'
                              : 'outline'
                          }
                          size="sm"
                          onClick={() => field.handleChange('24:00')}
                          aria-pressed={field.state.value === '24:00'}
                        >
                          {lt('endAtMidnight')}
                        </Button>
                        {field.state.value === '24:00' && (
                          <span
                            role="status"
                            className="text-muted-foreground text-xs"
                          >
                            {lt('midnightSelected')}
                          </span>
                        )}
                      </Field>
                    )}
                  </form.Field>
                </>
              ) : null;
            }}
          </form.Subscribe>
        </div>
        <form.Field name="reason">
          {(field) => (
            <Field label={t('leave.reason')}>
              <Textarea
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
                onBlur={field.handleBlur}
                maxLength={1000}
                required
              />
            </Field>
          )}
        </form.Field>
      </fieldset>
      <form.Subscribe selector={(state) => state.values}>
        {(values) => {
          const data = input(values);
          const current =
            !preview.isPending &&
            !preview.error &&
            (!configuration.managed ||
              policies.some(
                (policy) =>
                  policy.id === values.policyId &&
                  policyUnits(policy).includes(values.unit)
              )) &&
            preview.data?.fingerprint === previewKey(data)
              ? preview.data.result
              : undefined;
          return (
            <div className="space-y-4">
              {!configuration.managed && (
                <LegacyEmploymentWarning
                  companyId={companyId}
                  data={data}
                  onAssessment={setLegacyAssessment}
                />
              )}
              {configuration.managed && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      busy ||
                      preview.isPending ||
                      !values.policyId ||
                      !policies.some(
                        (policy) =>
                          policy.id === values.policyId &&
                          policyUnits(policy).includes(values.unit)
                      ) ||
                      !values.startOn ||
                      !values.endOn
                    }
                    onClick={() => {
                      setError('');
                      setAckFingerprint('');
                      preview.mutate(data);
                    }}
                  >
                    {preview.isPending ? lt('loading') : lt('preview')}
                  </Button>
                  <ErrorNotice error={preview.error} />
                  {preview.data && !current && (
                    <p className="text-muted-foreground text-sm" role="status">
                      {lt('previewChanged')}
                    </p>
                  )}
                  {current && (
                    <section
                      className="bg-muted/40 space-y-4 rounded-xl border p-4"
                      aria-label={lt('approvalPath')}
                    >
                      <div className="flex flex-wrap gap-4 text-sm">
                        <p>
                          <strong>{lt('calculatedDuration')}: </strong>
                          <Minutes value={current.durationMinutes} />
                        </p>
                        {!current.funding &&
                          current.quotaMode === 'unlimited' && (
                            <p>
                              <strong>{lt('available')}: </strong>
                              {lt('unlimitedQuota')}
                            </p>
                          )}
                        {!current.funding &&
                          current.quotaMode !== 'unlimited' &&
                          !current.yearBreakdown &&
                          current.availableMinutes !== undefined && (
                            <p>
                              <strong>{lt('available')}: </strong>
                              <Minutes value={current.availableMinutes} />
                            </p>
                          )}
                      </div>
                      {current.yearBreakdown && (
                        <LeaveYearBreakdown entries={current.yearBreakdown} />
                      )}
                      {current.policyId &&
                        current.calculationMode !== 'roster' && (
                          <p role="status" className="text-sm leading-6">
                            {lt('fixedPolicyTimeNotice')}
                          </p>
                        )}
                      <p className="text-muted-foreground text-xs">
                        {lt('policy')} v{current.policyRevision} ·{' '}
                        {lt('workflow')} v{current.workflowRevision} ·{' '}
                        {current.routeName &&
                          configuredText(
                            current.routeName,
                            current.workflowMatch?.routeNameTranslations,
                            getLocale()
                          )}
                      </p>
                      {current.employmentEndConflict && (
                        <p role="status" className="text-sm font-medium">
                          {lt('employmentEndWarning')}
                        </p>
                      )}
                      {current.payrollProtected && (
                        <p className="text-sm font-medium" role="status">
                          {lt('payrollProtected')}
                        </p>
                      )}
                      {current.medicalEvidence?.requiredBeforeFinalApproval && (
                        <p className="text-sm" role="status">
                          {lt('proofRequiredHelp')}
                          {current.medicalEvidence.dueOn && (
                            <>
                              {' '}
                              · {lt('proofDueOn')}:{' '}
                              {current.medicalEvidence.dueOn}
                            </>
                          )}
                        </p>
                      )}
                      {!!current.blockers.length && (
                        <ul
                          className="text-destructive list-inside list-disc text-sm"
                          role="alert"
                        >
                          {current.blockers.map((blocker, index) => {
                            const codes = [
                              ...(current.eligibilityBlockers ?? []),
                              ...(current.blockerCodes ?? []),
                            ].filter((entry) => entry.index === index);
                            const key = leaveEligibilityBlockerKey(
                              blocker,
                              codes.length === 1 ? codes[0].code : undefined
                            );
                            return (
                              <li key={`${index}-${blocker}`}>
                                {key ? lt(key) : blocker}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {current.calculationMode === 'roster' &&
                        (() => {
                          const detail = rosterDisplay(
                            current,
                            capability,
                            'roster',
                            values.policyId
                          );
                          return detail ? (
                            <RosterPreviewDetails value={detail} />
                          ) : null;
                        })()}
                      <LeaveDayExplanations
                        days={current.dayExplanations}
                        companyId={companyId}
                      />
                      {current.funding && (
                        <FundingSummary
                          funding={current.funding}
                          companyId={companyId}
                        />
                      )}
                      <ApprovalStages
                        stages={current.stages}
                        workflowMatch={current.workflowMatch}
                        workflowName={current.workflowName}
                        workflowNameTranslations={
                          current.workflowNameTranslations
                        }
                      />
                      <p className="text-muted-foreground text-xs leading-5">
                        {lt(leavePreviewAccountingKey(current.quotaMode))}
                      </p>
                    </section>
                  )}
                </>
              )}
              {((configuration.managed && current?.employmentEndConflict) ||
                (!configuration.managed &&
                  legacyAssessment.fingerprint ===
                    JSON.stringify([companyId, data]) &&
                  legacyAssessment.status === 'warning')) && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={
                      ackFingerprint === JSON.stringify([companyId, data])
                    }
                    onChange={(event) =>
                      setAckFingerprint(
                        event.target.checked
                          ? JSON.stringify([companyId, data])
                          : ''
                      )
                    }
                  />
                  {lt('employmentWarningAcknowledge')}
                </label>
              )}
              <ErrorNotice error={error} />
              <Button
                type="submit"
                disabled={
                  busy ||
                  preview.isPending ||
                  !values.reason.trim() ||
                  (values.unit === 'day' && values.endOn < values.startOn) ||
                  (configuration.managed &&
                    (!current?.canSubmit ||
                      !current.previewFingerprint ||
                      (!!current.employmentEndConflict &&
                        ackFingerprint !==
                          JSON.stringify([companyId, data])))) ||
                  (!configuration.managed &&
                    (legacyAssessment.fingerprint !==
                      JSON.stringify([companyId, data]) ||
                      !canContinueEmploymentWarning(
                        legacyAssessment.status,
                        true
                      ) ||
                      !canContinueEmploymentWarning(
                        legacyAssessment.status,
                        ackFingerprint === JSON.stringify([companyId, data])
                      )))
                }
              >
                {t('leave.submit')}
              </Button>
            </div>
          );
        }}
      </form.Subscribe>
    </form>
  );
}

/** Advisory preview is independent of legacy submission and ignores stale responses. */
function LegacyEmploymentWarning({
  companyId,
  data,
  onAssessment,
}: {
  companyId: string;
  data: LeaveApplicationInput;
  onAssessment: (value: {
    fingerprint: string;
    status: 'pending' | 'clear' | 'warning' | 'unavailable';
  }) => void;
}) {
  const [state, setState] = useState<
    'pending' | 'clear' | 'warning' | 'unavailable'
  >('pending');
  const [attempt, setAttempt] = useState(0);
  const fingerprint = JSON.stringify(data);
  const assessmentKey = JSON.stringify([companyId, data]);
  useEffect(() => {
    let current = true;
    setState('pending');
    onAssessment({ fingerprint: assessmentKey, status: 'pending' });
    const timer = setTimeout(() => {
      const params = Object.fromEntries(
        Object.entries(JSON.parse(fingerprint)).map(([k, v]) => [k, String(v)])
      );
      apiGet<LeavePreview>(managementUrl(companyId, 'preview', params))
        .then((result) => {
          if (!fixedLeavePreviewCompatible(result))
            throw new Error('unsupported_leave_preview');
          if (current) {
            const status = result.employmentEndConflict ? 'warning' : 'clear';
            setState(status);
            onAssessment({ fingerprint: assessmentKey, status });
          }
        })
        .catch(() => {
          if (current) {
            setState('unavailable');
            onAssessment({ fingerprint: assessmentKey, status: 'unavailable' });
          }
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [companyId, fingerprint, assessmentKey, attempt, onAssessment]);
  if (state === 'pending' || state === 'clear') return null;
  return (
    <p role="status" className="text-sm font-medium">
      {lt(
        state === 'warning'
          ? 'employmentEndWarning'
          : 'employmentWarningUnavailable'
      )}
      {state === 'unavailable' && (
        <Button
          type="button"
          variant="outline"
          onClick={() => setAttempt(attempt + 1)}
        >
          {lt('employmentWarningRetry')}
        </Button>
      )}
    </p>
  );
}
