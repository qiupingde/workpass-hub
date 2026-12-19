import { useState } from 'react';

import type {
  PayrollWindowInput,
  PayrollWindowPeriod,
} from '@/config/hr/payroll-windows';
import { Button } from '@/components/ui/button';

import {
  calendarDate,
  calendarMonth,
  calendarRange,
  Entry,
  Notice,
  periodLabel,
  pt,
  Select,
  Summary,
  Toggle,
} from './common';
import { importText } from './import-copy';
import {
  inclusiveDays,
  naturalMonths,
  periodTemplate,
} from './window-validation';

export function WindowFields({
  value,
  onChange,
  confirmed,
  onConfirm,
}: {
  value: PayrollWindowInput;
  onChange: (v: PayrollWindowInput) => void;
  confirmed: boolean;
  onConfirm: (v: boolean) => void;
}) {
  const [template, setTemplate] = useState<
    'custom' | 'month' | 'first' | 'second'
  >('custom');
  const [month, setMonth] = useState(''),
    [cutoff, setCutoff] = useState('');
  const range =
    template === 'custom' ? null : periodTemplate(template, month, cutoff);
  const days = inclusiveDays(value.startOn, value.endOn);
  return (
    <section className="space-y-4 rounded border p-4">
      <h3 className="font-semibold">{pt('regularWindow')}</h3>
      <Notice>{pt('windowHelp')}</Notice>
      <div className="grid gap-3 md:grid-cols-3">
        <Select
          label="windowTemplate"
          value={template}
          onChange={(v) => setTemplate(v as typeof template)}
        >
          {['custom', 'month', 'first', 'second'].map((v) => (
            <option key={v} value={v}>
              {pt('template.' + v)}
            </option>
          ))}
        </Select>
        {template !== 'custom' && (
          <Entry
            label="templateMonth"
            type="month"
            value={month}
            onChange={setMonth}
          />
        )}
        {['first', 'second'].includes(template) && (
          <Entry
            label="cutoffDay"
            type="number"
            value={cutoff}
            onChange={setCutoff}
          />
        )}
      </div>
      {template !== 'custom' && (
        <div className="space-y-2">
          <p>
            {range
              ? calendarRange(range.startOn, range.endOn)
              : pt('chooseTemplateDates')}
          </p>
          <Button
            variant="outline"
            disabled={!range}
            onClick={() => range && onChange({ ...value, ...range })}
          >
            {pt('applyTemplate')}
          </Button>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Entry
          label="coverageStart"
          type="date"
          value={value.startOn}
          onChange={(startOn) => onChange({ ...value, startOn })}
          required
        />
        <Entry
          label="coverageEnd"
          type="date"
          value={value.endOn}
          onChange={(endOn) => onChange({ ...value, endOn })}
          required
        />
        <Entry
          label="postingMonth"
          type="month"
          value={value.postingMonth}
          onChange={(postingMonth) => onChange({ ...value, postingMonth })}
          required
        />
        <Entry
          label="scheduledPayOn"
          type="date"
          value={value.scheduledPayOn}
          onChange={(scheduledPayOn) => onChange({ ...value, scheduledPayOn })}
          required
        />
      </div>
      {days !== null && days <= 31 && (
        <p>
          {pt('coveredDays')}: {days} · {pt('naturalMonths')}:{' '}
          {naturalMonths(value.startOn, value.endOn)
            .map(calendarMonth)
            .join(' · ')}
        </p>
      )}
      <Notice>{pt('paymentPlanHelp')}</Notice>
      <Toggle
        checked={confirmed}
        onChange={onConfirm}
        label={pt('confirmMonthEndPosting')}
      />
    </section>
  );
}

export function WindowSummary({
  value,
  compact = false,
}: {
  value: PayrollWindowPeriod;
  compact?: boolean;
}) {
  const legacy = value.kind === 'legacy_month';
  return (
    <section className="space-y-2">
      <p className="font-medium">
        {legacy
          ? importText('legacyCoverageUnknown')
          : periodLabel(value.startOn, value.endOn)}{' '}
        · {pt('periodKind.' + value.kind)}
      </p>
      <p>
        {pt('postingMonth')}: {calendarMonth(value.postingMonth)} ·{' '}
        {pt('scheduledPayOn')}: {calendarDate(value.scheduledPayOn)}
      </p>
      {!compact && (
        <Summary
          rows={[
            ...(!legacy
              ? [
                  [
                    pt('naturalMonths'),
                    value.naturalMonths.map(calendarMonth).join(' · '),
                  ] as [string, string],
                ]
              : []),
            [pt('timezone'), value.timezone],
            [
              pt('fixedAllowancePosting'),
              value.fixedAllowancePosting === 'month_end'
                ? pt('monthEndPosting')
                : pt('notRecorded'),
            ],
          ]}
        />
      )}
    </section>
  );
}
