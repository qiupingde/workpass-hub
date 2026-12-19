import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  ScheduleBreakDeduction,
  ScheduleDayRule,
  ScheduleRoundingRule,
  ScheduleShiftDefinition,
  ScheduleShiftVersion,
} from '@/config/hr/scheduling';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { today } from '../workspace/helpers';
import {
  ErrorNotice,
  Field,
  Notice,
  panelClass,
  selectClass,
  st,
  Toggle,
} from './common';
import { DayEditor } from './day-editor';
import { useScheduleWrite, type ScheduleContext } from './use-scheduling';

const roundingDefault = (): ScheduleRoundingRule => ({
  minimumMinutes: 0,
  roundingMinutes: 1,
  rounding: 'floor',
});
const defaultDays = (): ScheduleDayRule[] =>
  Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    dayType: i < 5 ? 'work' : 'rest',
    startMinute: i < 5 ? 540 : null,
    endMinute: i < 5 ? 1080 : null,
    breaks: i < 5 ? [{ startMinute: 720, endMinute: 780 }] : [],
  }));
const roundingKeys = [
  'earlyOvertime',
  'lateOvertime',
  'restDay',
  'publicHoliday',
] as const;
type RoundingKey = (typeof roundingKeys)[number];

export function ShiftEditor({
  ctx,
  record,
  copy,
  maxBreaks,
  close,
  onSaved,
}: {
  ctx: ScheduleContext;
  record?: ScheduleShiftVersion;
  copy?: boolean;
  maxBreaks: number;
  close: () => void;
  onSaved: () => void;
}) {
  const source = record?.definition;
  const [days, setDays] = useState<ScheduleDayRule[]>(() =>
    source ? structuredClone(source.days) : defaultDays()
  );
  const [rounding, setRounding] = useState<
    Record<RoundingKey, ScheduleRoundingRule>
  >(() => ({
    earlyOvertime: source?.earlyOvertime ?? roundingDefault(),
    lateOvertime: source?.lateOvertime ?? roundingDefault(),
    restDay: source?.restDay ?? roundingDefault(),
    publicHoliday: source?.publicHoliday ?? roundingDefault(),
  }));
  const [breakDeduction, setBreakDeduction] = useState<ScheduleBreakDeduction>(
    source?.breakDeduction ?? 'fixed_plus_actual'
  );
  const [error, setError] = useState('');
  const write = useScheduleWrite(ctx);
  const form = useForm({
    defaultValues: {
      code: copy ? '' : (source?.code ?? ''),
      name: source?.name ?? '',
      enabled: source?.enabled ?? true,
      validFrom: source?.validFrom ?? today(),
      validUntil: source?.validUntil ?? '',
      lateGraceMinutes: String(source?.lateGraceMinutes ?? 0),
      earlyLeaveGraceMinutes: String(source?.earlyLeaveGraceMinutes ?? 0),
      maxWorkMinutes:
        source?.maxWorkMinutes == null ? '' : String(source.maxWorkMinutes),
    },
    validators: {
      onSubmit: z.object({
        code: z
          .string()
          .trim()
          .regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/, st('codeHelp')),
        name: z
          .string()
          .trim()
          .min(1, st('required'))
          .max(100, st('nameLimit')),
        enabled: z.boolean(),
        validFrom: z.string().min(1, st('required')),
        validUntil: z.string(),
        lateGraceMinutes: z.string(),
        earlyLeaveGraceMinutes: z.string(),
        maxWorkMinutes: z.string(),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      const invalidDay = days.find((day) => {
        if (day.startMinute === null || day.endMinute === null)
          return (
            day.dayType === 'work' ||
            day.startMinute !== day.endMinute ||
            day.breaks.length > 0
          );
        return (
          !Number.isInteger(day.startMinute) ||
          !Number.isInteger(day.endMinute) ||
          day.startMinute < 0 ||
          day.startMinute >= 1440 ||
          day.endMinute <= day.startMinute ||
          day.endMinute > 2880 ||
          day.endMinute - day.startMinute > 1440 ||
          day.breaks.some(
            (period) =>
              !Number.isInteger(period.startMinute) ||
              !Number.isInteger(period.endMinute) ||
              period.startMinute < day.startMinute! ||
              period.endMinute > day.endMinute! ||
              period.endMinute <= period.startMinute
          )
        );
      });
      const lateGraceMinutes = Number(value.lateGraceMinutes),
        earlyLeaveGraceMinutes = Number(value.earlyLeaveGraceMinutes),
        maxWorkMinutes =
          value.maxWorkMinutes === '' ? null : Number(value.maxWorkMinutes);
      if (invalidDay) {
        setError(
          st('weekday.' + invalidDay.weekday) + ': ' + st('invalidPeriod')
        );
        return;
      }
      if (
        (value.validUntil && value.validUntil < value.validFrom) ||
        [lateGraceMinutes, earlyLeaveGraceMinutes].some(
          (n) => !Number.isInteger(n) || n < 0 || n > 240
        ) ||
        Object.values(rounding).some(
          (r) =>
            !Number.isInteger(r.minimumMinutes) ||
            r.minimumMinutes < 0 ||
            r.minimumMinutes > 1440
        ) ||
        (maxWorkMinutes !== null &&
          (!Number.isInteger(maxWorkMinutes) ||
            maxWorkMinutes < 1 ||
            maxWorkMinutes > 2880))
      ) {
        setError(st('invalidRules'));
        return;
      }
      const definition: ScheduleShiftDefinition = {
        code: value.code.trim(),
        name: value.name.trim(),
        enabled: value.enabled,
        validFrom: value.validFrom,
        validUntil: value.validUntil || null,
        days,
        ...rounding,
        lateGraceMinutes,
        earlyLeaveGraceMinutes,
        maxWorkMinutes,
        graceMode: 'anomaly_only',
        // The default is omitted so unchanged older definitions keep their exact form.
        ...(breakDeduction === 'actual_when_recorded'
          ? { breakDeduction }
          : {}),
      };
      try {
        await write.mutateAsync({
          action: 'shift.save',
          data: {
            ...(!copy && record
              ? { id: record.id, version: record.version }
              : {}),
            definition,
          },
        });
        onSaved();
      } catch {
        /* mutation supplies actionable error */
      }
    },
  });
  return (
    <form
      className={panelClass}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">
          {st(copy ? 'copyShift' : record ? 'editShift' : 'newShift')}
        </h2>
        <Button
          type="button"
          variant="ghost"
          disabled={write.isPending}
          onClick={close}
        >
          {st('close')}
        </Button>
      </div>
      {record?.status === 'published' && !copy && (
        <Notice>{st('publishedEditHelp')}</Notice>
      )}
      {copy && <Notice>{st('copyHelp')}</Notice>}
      <fieldset disabled={write.isPending} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <form.Field name="code">
            {(field) => (
              <TextField
                field={field}
                label={st('code')}
                required
                disabled={!!record && !copy}
              />
            )}
          </form.Field>
          <form.Field name="name">
            {(field) => <TextField field={field} label={st('name')} required />}
          </form.Field>
          <form.Field name="validFrom">
            {(field) => (
              <TextField
                field={field}
                label={st('validFrom')}
                type="date"
                required
              />
            )}
          </form.Field>
          <form.Field name="validUntil">
            {(field) => (
              <TextField field={field} label={st('validUntil')} type="date" />
            )}
          </form.Field>
        </div>
        <p className="text-muted-foreground text-xs">{st('codeHelp')}</p>
        <form.Field name="enabled">
          {(field) => (
            <Toggle
              label={st('enabled')}
              checked={field.state.value}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
        <Notice>{st('weeklyHelp')}</Notice>
        <div className="space-y-4">
          {days.map((day, index) => (
            <DayEditor
              key={day.weekday}
              day={day}
              maxBreaks={maxBreaks}
              onChange={(value) =>
                setDays(days.map((d, i) => (i === index ? value : d)))
              }
              onCopy={() =>
                setDays(
                  days.map((d) =>
                    d.weekday <= 5
                      ? { ...structuredClone(day), weekday: d.weekday }
                      : d
                  )
                )
              }
            />
          ))}
        </div>
        <h3 className="text-lg font-semibold">{st('calculationRules')}</h3>
        <Notice>{st('roundingHelp')}</Notice>
        <div className="grid gap-4 lg:grid-cols-2">
          {roundingKeys.map((key) => (
            <fieldset key={key} className="space-y-3 rounded-xl border p-4">
              <legend className="px-2 font-medium">
                {st('roundingBucket.' + key)}
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={st('minimumMinutes')}>
                  <Input
                    type="number"
                    min={0}
                    max={1440}
                    step={1}
                    required
                    value={
                      Number.isFinite(rounding[key].minimumMinutes)
                        ? rounding[key].minimumMinutes
                        : ''
                    }
                    onChange={(e) =>
                      setRounding({
                        ...rounding,
                        [key]: {
                          ...rounding[key],
                          minimumMinutes:
                            e.target.value === ''
                              ? NaN
                              : Number(e.target.value),
                        },
                      })
                    }
                  />
                </Field>
                <Field label={st('roundingMinutes')}>
                  <select
                    className={selectClass}
                    value={rounding[key].roundingMinutes}
                    onChange={(e) =>
                      setRounding({
                        ...rounding,
                        [key]: {
                          ...rounding[key],
                          roundingMinutes: Number(
                            e.target.value
                          ) as ScheduleRoundingRule['roundingMinutes'],
                        },
                      })
                    }
                  >
                    {[1, 5, 10, 15, 30, 60].map((n) => (
                      <option value={n} key={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={st('roundingMode')}>
                  <select
                    className={selectClass}
                    value={rounding[key].rounding}
                    onChange={(e) =>
                      setRounding({
                        ...rounding,
                        [key]: {
                          ...rounding[key],
                          rounding: e.target
                            .value as ScheduleRoundingRule['rounding'],
                        },
                      })
                    }
                  >
                    {['floor', 'ceil', 'nearest'].map((mode) => (
                      <option key={mode} value={mode}>
                        {st('rounding.' + mode)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </fieldset>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              'lateGraceMinutes',
              'earlyLeaveGraceMinutes',
              'maxWorkMinutes',
            ] as const
          ).map((key) => (
            <form.Field name={key} key={key}>
              {(field) => (
                <TextField
                  field={field}
                  label={st(key)}
                  type="number"
                  required={key !== 'maxWorkMinutes'}
                />
              )}
            </form.Field>
          ))}
        </div>
        <Notice>{st('graceHelp')}</Notice>
        <Field label={st('breakDeductionLabel')}>
          <select
            className={selectClass}
            value={breakDeduction}
            onChange={(e) =>
              setBreakDeduction(e.target.value as ScheduleBreakDeduction)
            }
          >
            {(['fixed_plus_actual', 'actual_when_recorded'] as const).map(
              (mode) => (
                <option key={mode} value={mode}>
                  {st('breakDeductionMode.' + mode)}
                </option>
              )
            )}
          </select>
        </Field>
        <Notice>{st('breakDeductionHelp')}</Notice>
        <ErrorNotice error={error || write.error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={write.isPending}>
            {st('saveDraft')}
          </Button>
          <Button type="button" variant="outline" onClick={close}>
            {st('cancel')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
