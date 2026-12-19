import type { WorkQuantityAllowanceDefinition } from '@/config/hr/work-quantities';
import { localeNames, supportedLocales } from '@/config/locale';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import { AllowanceExamples } from './allowance-examples';
import { Choice, Field, Notice, NumberField, qt, Toggle } from './common';
import { FractionFields } from './editor-fields';
import {
  changeAllowanceMeasurement,
  changeAllowanceUnit,
} from './editor-model';

export function AllowanceFields({
  value,
  onChange,
  maxExamples,
}: {
  value: WorkQuantityAllowanceDefinition;
  onChange: (v: WorkQuantityAllowanceDefinition) => void;
  maxExamples: number;
}) {
  return (
    <div className="space-y-5">
      <details className="rounded border p-3">
        <summary>{t('tenant_templates.unit_name_translations')}</summary>
        <p className="text-muted-foreground text-sm">
          {t('payrollSettlement.manualLabelTranslationHelp')}
        </p>
        <p className="text-muted-foreground text-sm">
          {qt('allowanceTranslationMergeHelp')}
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          {supportedLocales.map((locale) => (
            <label key={locale} className="block text-sm">
              <span className="mb-1 block leading-loose">
                {localeNames[locale]}
              </span>
              <Input
                maxLength={120}
                value={value.nameTranslations?.[locale] ?? ''}
                onChange={(event) => {
                  const translations = { ...value.nameTranslations };
                  if (event.target.value)
                    translations[locale] = event.target.value;
                  else delete translations[locale];
                  onChange({ ...value, nameTranslations: translations });
                }}
              />
            </label>
          ))}
        </div>
      </details>
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice
          label={qt('measurement')}
          group="measurement"
          value={value.measurement}
          options={[
            'canonical_work',
            'canonical_overtime',
            'adjusted_eligible',
          ]}
          onChange={(measurement) =>
            onChange(changeAllowanceMeasurement(value, measurement))
          }
        />
        <Choice
          label={qt('unit')}
          group="unit"
          value={value.unit}
          options={['occurrence', 'day', 'hour', 'fixed_period']}
          onChange={(unit) => onChange(changeAllowanceUnit(value, unit))}
        />
        <NumberField
          label={qt('minimumMinutes')}
          value={value.minimumMinutes}
          onChange={(minimumMinutes) => onChange({ ...value, minimumMinutes })}
        />
        {value.unit === 'occurrence' && (
          <Choice
            label={qt('occurrence')}
            group="occurrence"
            value={value.occurrence}
            options={
              value.measurement === 'canonical_work'
                ? ['calendar_date', 'attendance_session']
                : ['calendar_date']
            }
            onChange={(occurrence) => onChange({ ...value, occurrence })}
          />
        )}
        {value.unit === 'day' && (
          <>
            <Choice
              label={qt('dayMode')}
              group="dayMode"
              value={value.dayMode}
              options={['whole', 'proportional']}
              onChange={(dayMode) =>
                onChange({
                  ...value,
                  dayMode,
                  dailyMinutes:
                    dayMode === 'proportional' &&
                    value.dayMode !== 'proportional'
                      ? NaN
                      : dayMode === 'whole' &&
                          !Number.isFinite(value.dailyMinutes)
                        ? 1
                        : value.dailyMinutes,
                })
              }
            />
            {value.dayMode === 'proportional' && (
              <NumberField
                label={qt('dailyMinutes')}
                max={1440}
                value={value.dailyMinutes}
                min={1}
                onChange={(dailyMinutes) =>
                  onChange({ ...value, dailyMinutes })
                }
              />
            )}
          </>
        )}
        {value.unit === 'fixed_period' ? (
          <Choice
            label={qt('proration')}
            group="proration"
            value={value.proration}
            options={['calendar_days', 'qualified_days']}
            onChange={(proration) => onChange({ ...value, proration })}
          />
        ) : (
          <Toggle
            label={qt('perSite')}
            disabled={value.measurement === 'adjusted_eligible'}
            checked={value.perSite}
            onChange={(perSite) => onChange({ ...value, perSite })}
          />
        )}
      </div>
      {value.unit === 'fixed_period' && <Notice>{qt('fixedMonthHelp')}</Notice>}
      <Notice>{qt('unitHelp.' + value.unit)}</Notice>
      {value.measurement === 'adjusted_eligible' && (
        <Notice>{qt('adjustedEligibilityHelp')}</Notice>
      )}
      <Toggle
        label={qt('limitQuantity')}
        checked={value.maximumQuantity !== null}
        onChange={(checked) =>
          onChange({
            ...value,
            maximumQuantity: checked ? { numerator: 0, denominator: 1 } : null,
          })
        }
      />
      {value.maximumQuantity !== null && (
        <FractionFields
          label={qt('maximumQuantity')}
          value={value.maximumQuantity}
          onChange={(maximumQuantity) =>
            onChange({ ...value, maximumQuantity })
          }
        />
      )}
      <Notice>{qt('maximumQuantityHelp')}</Notice>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={qt('stackingGroup')} hint={qt('stackingHelp')}>
          <Input
            required
            maxLength={40}
            pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,39}"
            value={value.stackingGroup}
            onChange={(e) =>
              onChange({ ...value, stackingGroup: e.target.value })
            }
          />
        </Field>
        <Toggle
          label={qt('allowStacking')}
          checked={value.allowStacking}
          onChange={(allowStacking) => onChange({ ...value, allowStacking })}
        />
      </div>
      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend>{qt('rateSnapshot')}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={qt('currency')}>
            <Input
              required
              pattern="[A-Z]{3}"
              maxLength={3}
              value={value.rate.currency}
              onChange={(e) =>
                onChange({
                  ...value,
                  rate: {
                    ...value.rate,
                    currency: e.target.value.toUpperCase(),
                  },
                })
              }
            />
          </Field>
          <NumberField
            label={qt('rateMinorUnits')}
            max={1000000000}
            hint={qt('minorUnitsHelp')}
            value={value.rate.minorUnits}
            onChange={(minorUnits) =>
              onChange({ ...value, rate: { ...value.rate, minorUnits } })
            }
          />
        </div>
        <FractionFields
          label={qt('ratePer')}
          value={value.rate.per}
          onChange={(per) =>
            onChange({ ...value, rate: { ...value.rate, per } })
          }
        />
        <Notice>{qt('moneyNotCalculated')}</Notice>
      </fieldset>
      <AllowanceExamples
        value={value.examples}
        date={value.effectiveFrom}
        maxExamples={maxExamples}
        onChange={(examples) => onChange({ ...value, examples })}
      />
    </div>
  );
}
