import type { ScheduleInterval } from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { clock, Field, selectClass, st } from './common';

export function MinuteInput({
  label,
  value,
  onChange,
  sameDay = false,
  end = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  sameDay?: boolean;
  end?: boolean;
}) {
  const offset = Math.floor(value / 1440);
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Input
          type="time"
          required
          value={clock(value)}
          onChange={(e) => {
            const [hour, minute] = e.target.value.split(':').map(Number);
            if (Number.isFinite(hour) && Number.isFinite(minute))
              onChange(offset * 1440 + hour * 60 + minute);
          }}
        />
        {!sameDay && (
          <select
            aria-label={`${label} · ${st('dayOffset')}`}
            className={selectClass}
            value={offset}
            onChange={(e) =>
              onChange(Number(e.target.value) * 1440 + (value % 1440))
            }
          >
            <option value={0}>{st('sameDay')}</option>
            <option value={1}>{st('nextDay')}</option>
            {end && <option value={2}>{st('secondMidnight')}</option>}
          </select>
        )}
      </div>
    </Field>
  );
}
export function IntervalEditor({
  label,
  items,
  onChange,
  max,
  planned,
}: {
  label: string;
  items: ScheduleInterval[];
  onChange: (items: ScheduleInterval[]) => void;
  max: number;
  planned?: ScheduleInterval;
}) {
  return (
    <fieldset className="space-y-3 rounded-lg border p-3">
      <legend className="px-2 text-sm font-medium">
        {label} ({items.length}/{max})
      </legend>
      {items.map((item, index) => (
        <div
          key={index}
          className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
        >
          <MinuteInput
            label={`${st('start')} ${index + 1}`}
            value={item.startMinute}
            onChange={(value) =>
              onChange(
                items.map((row, i) =>
                  i === index ? { ...row, startMinute: value } : row
                )
              )
            }
          />
          <MinuteInput
            label={`${st('end')} ${index + 1}`}
            value={item.endMinute}
            end
            onChange={(value) =>
              onChange(
                items.map((row, i) =>
                  i === index ? { ...row, endMinute: value } : row
                )
              )
            }
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          >
            {st('remove')}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={items.length >= max}
        onClick={() => {
          const start = planned ? planned.startMinute : 720;
          onChange([
            ...items,
            {
              startMinute: start,
              endMinute: Math.min(planned?.endMinute ?? 2880, start + 60),
            },
          ]);
        }}
      >
        {st('addInterval')}
      </Button>
    </fieldset>
  );
}
