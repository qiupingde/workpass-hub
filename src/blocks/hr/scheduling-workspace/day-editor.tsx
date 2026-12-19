import type { ScheduleDayRule, ScheduleDayType } from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';

import { Field, selectClass, st, Toggle } from './common';
import { IntervalEditor, MinuteInput } from './interval-editor';

export function DayEditor({
  day,
  onChange,
  onCopy,
  maxBreaks,
}: {
  day: ScheduleDayRule;
  onChange: (day: ScheduleDayRule) => void;
  onCopy: () => void;
  maxBreaks: number;
}) {
  const hasPeriod = day.startMinute !== null && day.endMinute !== null;
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{st('weekday.' + day.weekday)}</h3>
        <Button type="button" variant="ghost" onClick={onCopy}>
          {st('copyWeekdays')}
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label={st('dayType')}>
          <select
            className={selectClass}
            value={day.dayType}
            onChange={(e) => {
              const dayType = e.target.value as ScheduleDayType;
              onChange({
                ...day,
                dayType,
                ...(dayType === 'work' && !hasPeriod
                  ? { startMinute: 540, endMinute: 1080, breaks: [] }
                  : {}),
              });
            }}
          >
            {(['work', 'rest', 'non_work'] as const).map((type) => (
              <option key={type} value={type}>
                {st('dayType.' + type)}
              </option>
            ))}
          </select>
        </Field>
        {hasPeriod && (
          <>
            <MinuteInput
              label={st('start')}
              value={day.startMinute!}
              sameDay
              onChange={(value) => onChange({ ...day, startMinute: value })}
            />
            <MinuteInput
              label={st('end')}
              value={day.endMinute!}
              end
              onChange={(value) => onChange({ ...day, endMinute: value })}
            />
          </>
        )}
      </div>
      {day.dayType !== 'work' && (
        <Toggle
          label={st('keepPeriod')}
          checked={hasPeriod}
          onChange={(enabled) =>
            onChange({
              ...day,
              startMinute: enabled ? 540 : null,
              endMinute: enabled ? 1080 : null,
              breaks: [],
            })
          }
        />
      )}
      {day.dayType !== 'work' && (
        <p className="text-muted-foreground text-sm">{st('restNormalZero')}</p>
      )}
      {hasPeriod && (
        <IntervalEditor
          label={st('fixedBreaks')}
          items={day.breaks}
          max={maxBreaks}
          planned={{ startMinute: day.startMinute!, endMinute: day.endMinute! }}
          onChange={(breaks) => onChange({ ...day, breaks })}
        />
      )}
    </section>
  );
}
