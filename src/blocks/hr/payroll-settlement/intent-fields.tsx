import type { PayrollSettlementIntent } from '@/config/hr/payroll-settlement';
import { localeNames, supportedLocales } from '@/config/locale';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import { clockMinute, Entry, Note, Notice, pt, Select } from './common';
import { MoneyInput } from './fields';
import { minuteValue } from './validation';

export function IntentFields<
  T extends Omit<PayrollSettlementIntent, 'period'>,
>({
  value: i,
  onChange,
  limits,
  canTranslateManualLabels,
}: {
  value: T;
  onChange: (v: T) => void;
  limits: { maxManualLines: number; maxAbsenceIntervals: number };
  canTranslateManualLabels?: boolean;
}) {
  return (
    <div className="space-y-5">
      <h3 className="font-semibold">{pt('manualLines')}</h3>
      <Notice>{pt('manualHelp')}</Notice>
      {i.manualLines.map((x, k) => (
        <section className="space-y-3 rounded border p-4" key={x.key}>
          <div className="grid gap-3 md:grid-cols-3">
            <Select
              label="kind"
              value={x.kind}
              onChange={(kind) =>
                onChange({
                  ...i,
                  manualLines: i.manualLines.map((r, n) =>
                    n === k ? { ...r, kind: kind as typeof x.kind } : r
                  ),
                })
              }
            >
              {[
                'bonus',
                'reimbursement',
                'other_earning',
                'other_deduction',
              ].map((s) => (
                <option key={s} value={s}>
                  {pt(s)}
                </option>
              ))}
            </Select>
            <Entry
              label="lineLabel"
              value={x.label}
              onChange={(label) =>
                onChange({
                  ...i,
                  manualLines: i.manualLines.map((r, n) =>
                    n === k ? { ...r, label } : r
                  ),
                })
              }
              required
            />
            <MoneyInput
              label="amount"
              value={x.amountCents}
              onChange={(amountCents) =>
                onChange({
                  ...i,
                  manualLines: i.manualLines.map((r, n) =>
                    n === k ? { ...r, amountCents } : r
                  ),
                })
              }
            />
          </div>
          {canTranslateManualLabels && (
            <details className="rounded border p-3">
              <summary>{t('tenant_templates.unit_name_translations')}</summary>
              <p className="text-muted-foreground text-sm">
                {pt('manualLabelTranslationHelp')}
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {supportedLocales.map((locale) => (
                  <label key={locale} className="text-sm">
                    {localeNames[locale]}
                    <Input
                      maxLength={120}
                      value={x.labelTranslations?.[locale] ?? ''}
                      onChange={(event) => {
                        const translations = { ...x.labelTranslations };
                        if (event.target.value)
                          translations[locale] = event.target.value;
                        else delete translations[locale];
                        onChange({
                          ...i,
                          manualLines: i.manualLines.map((row, index) =>
                            index === k
                              ? { ...row, labelTranslations: translations }
                              : row
                          ),
                        });
                      }}
                    />
                  </label>
                ))}
              </div>
            </details>
          )}
          <Note
            label="employeeExplanation"
            value={x.employeeExplanation}
            onChange={(employeeExplanation) =>
              onChange({
                ...i,
                manualLines: i.manualLines.map((r, n) =>
                  n === k ? { ...r, employeeExplanation } : r
                ),
              })
            }
          />
          <Note
            label="managementReason"
            value={x.managementReason}
            onChange={(managementReason) =>
              onChange({
                ...i,
                manualLines: i.manualLines.map((r, n) =>
                  n === k ? { ...r, managementReason } : r
                ),
              })
            }
          />
          <Button
            variant="ghost"
            onClick={() =>
              onChange({
                ...i,
                manualLines: i.manualLines.filter((_, n) => n !== k),
              })
            }
          >
            {pt('remove')}
          </Button>
        </section>
      ))}
      <Button
        variant="outline"
        disabled={i.manualLines.length >= limits.maxManualLines}
        onClick={() =>
          onChange({
            ...i,
            manualLines: [
              ...i.manualLines,
              {
                key: crypto.randomUUID(),
                kind: 'bonus',
                label: '',
                amountCents: NaN,
                employeeExplanation: '',
                managementReason: '',
              },
            ],
          })
        }
      >
        {pt('addManual')}
      </Button>
      <h3 className="font-semibold">{pt('absenceDays')}</h3>
      <Notice>{pt('absenceHelp')}</Notice>
      {i.absenceDays.map((x, k) => {
        const update = (v: Partial<typeof x>) =>
          onChange({
            ...i,
            absenceDays: i.absenceDays.map((r, n) =>
              n === k ? { ...r, ...v } : r
            ),
          });
        return (
          <section key={k} className="space-y-3 rounded border p-4">
            <Entry
              label="date"
              type="date"
              value={x.date}
              onChange={(date) => update({ date })}
              required
            />
            {x.intervals.map((v, j) => (
              <div key={j} className="grid gap-3 md:grid-cols-3">
                <Entry
                  label="startTime"
                  type="time"
                  value={
                    Number.isFinite(v.startMinute)
                      ? clockMinute(v.startMinute)
                      : ''
                  }
                  onChange={(s) =>
                    update({
                      intervals: x.intervals.map((r, n) =>
                        n === j
                          ? { ...r, startMinute: minuteValue(s) ?? NaN }
                          : r
                      ),
                    })
                  }
                  required
                />
                <div>
                  <Entry
                    label="endTime"
                    type="time"
                    value={
                      v.endMinute === 1440
                        ? ''
                        : Number.isFinite(v.endMinute)
                          ? clockMinute(v.endMinute)
                          : ''
                    }
                    onChange={(s) =>
                      update({
                        intervals: x.intervals.map((r, n) =>
                          n === j
                            ? { ...r, endMinute: minuteValue(s) ?? NaN }
                            : r
                        ),
                      })
                    }
                    required={v.endMinute !== 1440}
                  />
                  <Button
                    variant="ghost"
                    onClick={() =>
                      update({
                        intervals: x.intervals.map((r, n) =>
                          n === j ? { ...r, endMinute: 1440 } : r
                        ),
                      })
                    }
                  >
                    {pt('midnight')}
                    {v.endMinute === 1440 ? ' ✓' : ''}
                  </Button>
                </div>
                <Button
                  variant="ghost"
                  onClick={() =>
                    update({ intervals: x.intervals.filter((_, n) => n !== j) })
                  }
                >
                  {pt('remove')}
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              disabled={
                i.absenceDays.reduce((n, r) => n + r.intervals.length, 0) >=
                limits.maxAbsenceIntervals
              }
              onClick={() =>
                update({
                  intervals: [
                    ...x.intervals,
                    { startMinute: NaN, endMinute: NaN },
                  ],
                })
              }
            >
              {pt('addInterval')}
            </Button>
            <Note
              label="employeeExplanation"
              value={x.employeeExplanation}
              onChange={(employeeExplanation) =>
                update({ employeeExplanation })
              }
            />
            <Note
              label="managementReason"
              value={x.managementReason}
              onChange={(managementReason) => update({ managementReason })}
            />
            <Button
              variant="ghost"
              onClick={() =>
                onChange({
                  ...i,
                  absenceDays: i.absenceDays.filter((_, n) => n !== k),
                })
              }
            >
              {pt('removeDay')}
            </Button>
          </section>
        );
      })}
      <Button
        variant="outline"
        disabled={
          i.absenceDays.reduce((n, r) => n + r.intervals.length, 0) >=
          limits.maxAbsenceIntervals
        }
        onClick={() =>
          onChange({
            ...i,
            absenceDays: [
              ...i.absenceDays,
              {
                date: '',
                intervals: [{ startMinute: NaN, endMinute: NaN }],
                employeeExplanation: '',
                managementReason: '',
              },
            ],
          })
        }
      >
        {pt('addAbsence')}
      </Button>
      <Note
        label="employeeNote"
        value={i.employeeNote}
        onChange={(employeeNote) => onChange({ ...i, employeeNote })}
        required={false}
      />
      <Note
        label="managementNote"
        value={i.managementNote}
        onChange={(managementNote) => onChange({ ...i, managementNote })}
        required={false}
      />
    </div>
  );
}
