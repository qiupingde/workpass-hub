import type {
  TimeBatchOverride,
  TimeBatchTemplate,
} from '@/config/hr/time-batches';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { bt, Field, Toggle } from './common';

type Key = keyof TimeBatchTemplate;
const keys: Key[] = [
  'startTime',
  'endTime',
  'breakMinutes',
  'normalMinutes',
  'otMinutes',
  'remark',
];
export interface TimeInputState {
  values: Record<Key, string>;
  enabled: Record<Key, boolean>;
}
export function timeState(
  value: TimeBatchOverride | null | undefined
): TimeInputState {
  return {
    values: Object.fromEntries(
      keys.map((key) => [key, value?.[key] == null ? '' : String(value[key])])
    ) as Record<Key, string>,
    enabled: Object.fromEntries(
      keys.map((key) => [key, value != null && Object.hasOwn(value, key)])
    ) as Record<Key, boolean>,
  };
}
export function readTimeInput(
  state: TimeInputState,
  override: boolean
): TimeBatchOverride | TimeBatchTemplate {
  const result: TimeBatchOverride = {};
  for (const key of keys) {
    if (override && !state.enabled[key]) continue;
    const value = state.values[key];
    if (key === 'startTime' || key === 'endTime') {
      if (
        value &&
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(value) &&
        !(key === 'endTime' && value === '24:00')
      )
        throw new Error(bt('invalidTime'));
      result[key] = value || null;
    } else if (key === 'remark') result[key] = value;
    else {
      if (
        value.trim() === '' ||
        !Number.isInteger(Number(value)) ||
        Number(value) < 0 ||
        Number(value) > 1440
      )
        throw new Error(bt('explicitMinutes'));
      result[key] = Number(value);
    }
  }
  if (result.remark && result.remark.length > 4000)
    throw new Error(bt('remarkLimit'));
  return result;
}
export function TimeInput({
  value,
  onChange,
  override = false,
  disabled = false,
}: {
  value: TimeInputState;
  onChange: (value: TimeInputState) => void;
  override?: boolean;
  disabled?: boolean;
}) {
  const set = (key: Key, entry: string) =>
    onChange({ ...value, values: { ...value.values, [key]: entry } });
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm leading-6">
        {bt(override ? 'overrideHelp' : 'templateHelp')}
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {keys.map((key) => (
          <div
            key={key}
            className={
              key === 'remark'
                ? 'space-y-2 sm:col-span-2 lg:col-span-3'
                : 'space-y-2'
            }
          >
            {override && (
              <Toggle
                label={bt('overrideField') + ' · ' + bt(key)}
                checked={value.enabled[key]}
                disabled={disabled}
                onChange={(enabled) =>
                  onChange({
                    ...value,
                    enabled: { ...value.enabled, [key]: enabled },
                  })
                }
              />
            )}
            <Field label={bt(key)}>
              {key === 'remark' ? (
                <Textarea
                  maxLength={4000}
                  disabled={disabled || (override && !value.enabled[key])}
                  value={value.values[key]}
                  onChange={(event) => set(key, event.target.value)}
                />
              ) : key === 'startTime' || key === 'endTime' ? (
                <div className="space-y-2">
                  <Input
                    type="time"
                    disabled={disabled || (override && !value.enabled[key])}
                    value={
                      value.values[key] === '24:00' ? '' : value.values[key]
                    }
                    onChange={(event) => set(key, event.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disabled || (override && !value.enabled[key])}
                      onClick={() => set(key, '')}
                    >
                      {bt('clearTime')}
                    </Button>
                    {key === 'endTime' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-pressed={value.values[key] === '24:00'}
                        disabled={disabled || (override && !value.enabled[key])}
                        onClick={() => set(key, '24:00')}
                      >
                        {bt('endOfDay')}
                      </Button>
                    )}
                  </div>
                  {value.values[key] === '24:00' && (
                    <span className="text-sm">{bt('endOfDaySelected')}</span>
                  )}
                </div>
              ) : (
                <Input
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  disabled={disabled || (override && !value.enabled[key])}
                  value={value.values[key]}
                  placeholder={bt('notEntered')}
                  onChange={(event) => set(key, event.target.value)}
                />
              )}
            </Field>
          </div>
        ))}
      </div>
    </div>
  );
}
export function TimeValues({ value }: { value?: TimeBatchOverride | null }) {
  if (!value || !Object.keys(value).length)
    return <span className="text-muted-foreground">{bt('notEntered')}</span>;
  return (
    <dl className="grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
      {keys
        .filter((key) => Object.hasOwn(value, key))
        .map((key) => (
          <div key={key}>
            <dt className="text-muted-foreground inline">{bt(key)}: </dt>
            <dd className="inline break-words whitespace-pre-wrap">
              {value[key] === null || value[key] === '' ? '—' : value[key]}
            </dd>
          </div>
        ))}
    </dl>
  );
}
