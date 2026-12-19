import type { RosterDayPattern, RosterTarget } from '@/config/hr/roster';

import {
  IntervalEditor,
  MinuteInput,
} from '../scheduling-workspace/interval-editor';
import { Field, Notice, rt, selectClass, st, Toggle } from './common';
import { ShiftPicker } from './pickers';
import type { RosterContext } from './use-roster';

export function targetValid(target: RosterTarget | null): boolean {
  if (!target) return false;
  if (target.kind === 'unassigned') return true;
  if (!target.shiftId) return false;
  const rule = target.dayRuleOverride;
  if (!rule) return true;
  if ((rule.startMinute === null) !== (rule.endMinute === null)) return false;
  if (rule.startMinute === null)
    return rule.dayType !== 'work' && rule.breaks.length === 0;
  const end = rule.endMinute!;
  return (
    Number.isInteger(rule.startMinute) &&
    Number.isInteger(end) &&
    rule.startMinute >= 0 &&
    rule.startMinute < 1440 &&
    end > rule.startMinute &&
    end <= 2880 &&
    end - rule.startMinute <= 1440 &&
    rule.breaks.length <= 8 &&
    rule.breaks.every(
      (b) =>
        Number.isInteger(b.startMinute) &&
        Number.isInteger(b.endMinute) &&
        b.startMinute >= rule.startMinute! &&
        b.endMinute <= end &&
        b.endMinute > b.startMinute
    )
  );
}
export function TargetEditor({
  ctx,
  value,
  onChange,
  allowUnassigned = false,
  allowPattern = false,
}: {
  ctx: RosterContext;
  value: RosterTarget;
  onChange: (value: RosterTarget) => void;
  allowUnassigned?: boolean;
  allowPattern?: boolean;
}) {
  const rule = value.kind === 'shift' ? value.dayRuleOverride : null;
  const setRule = (next: RosterDayPattern | null) => {
    if (value.kind === 'shift') onChange({ ...value, dayRuleOverride: next });
  };
  return (
    <div className="space-y-4">
      {allowUnassigned && (
        <Field label={rt('target')}>
          <select
            className={selectClass}
            value={value.kind}
            onChange={(e) =>
              onChange(
                e.target.value === 'unassigned'
                  ? { kind: 'unassigned' }
                  : { kind: 'shift', shiftId: '' }
              )
            }
          >
            <option value="shift">{rt('target.shift')}</option>
            <option value="unassigned">{rt('target.unassigned')}</option>
          </select>
        </Field>
      )}
      {value.kind === 'unassigned' ? (
        <Notice>{rt('unassignedHelp')}</Notice>
      ) : (
        <>
          <ShiftPicker
            ctx={ctx}
            value={value.shiftId}
            onChange={(shiftId) => onChange({ ...value, shiftId })}
          />
          {allowPattern && (
            <Toggle
              label={rt('customDayRule')}
              checked={!!rule}
              onChange={(checked) =>
                setRule(
                  checked
                    ? {
                        dayType: 'work',
                        startMinute: 540,
                        endMinute: 1080,
                        breaks: [],
                      }
                    : null
                )
              }
            />
          )}{' '}
          {rule && (
            <div className="space-y-3 rounded-lg border p-4">
              <Notice>{rt('patternDoesNotPromote')}</Notice>
              <Field label={st('dayType')}>
                <select
                  className={selectClass}
                  value={rule.dayType}
                  onChange={(e) =>
                    setRule({
                      ...rule,
                      dayType: e.target.value as RosterDayPattern['dayType'],
                    })
                  }
                >
                  {(['work', 'rest', 'non_work'] as const).map((v) => (
                    <option key={v} value={v}>
                      {st('dayType.' + v)}
                    </option>
                  ))}
                </select>
              </Field>
              <Toggle
                label={rt('hasPeriod')}
                checked={rule.startMinute !== null}
                onChange={(checked) =>
                  setRule({
                    ...rule,
                    startMinute: checked ? 540 : null,
                    endMinute: checked ? 1080 : null,
                    breaks: [],
                  })
                }
              />
              {rule.startMinute !== null && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <MinuteInput
                      label={st('start')}
                      sameDay
                      value={rule.startMinute}
                      onChange={(v) => setRule({ ...rule, startMinute: v })}
                    />
                    <MinuteInput
                      label={st('end')}
                      end
                      value={rule.endMinute ?? 1080}
                      onChange={(v) => setRule({ ...rule, endMinute: v })}
                    />
                  </div>
                  <IntervalEditor
                    label={st('fixedBreaks')}
                    items={rule.breaks}
                    onChange={(breaks) => setRule({ ...rule, breaks })}
                    max={8}
                    planned={{
                      startMinute: rule.startMinute,
                      endMinute: rule.endMinute ?? 1080,
                    }}
                  />
                </>
              )}
            </div>
          )}
        </>
      )}
      {!targetValid(value) && (
        <p role="status" className="text-destructive text-sm">
          {rt('targetInvalid')}
        </p>
      )}
    </div>
  );
}
