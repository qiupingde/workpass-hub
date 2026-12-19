import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAdjustmentStep,
} from '@/config/hr/work-quantities';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Choice, Field, Notice, NumberField, qt, Toggle } from './common';
import { BucketFields, MetricFields } from './editor-fields';
import {
  moveItem,
  quantityBuckets,
  zeroBuckets,
  zeroMetrics,
} from './editor-model';

const offsetsUnworked = (s: WorkQuantityAdjustmentStep) =>
  s.kind === 'offset' &&
  (s.sourceMetric === 'late_arrival' || s.sourceMetric === 'early_departure');

export function AdjustmentFields({
  value,
  onChange,
  maxSteps,
  maxExamples,
}: {
  value: WorkQuantityAdjustmentDefinition;
  onChange: (v: WorkQuantityAdjustmentDefinition) => void;
  maxSteps: number;
  maxExamples: number;
}) {
  const step = (i: number, next: WorkQuantityAdjustmentStep) => {
    // The server rejects late/early offsets into normal time (a double deduction).
    const clean = offsetsUnworked(next)
      ? {
          ...next,
          targetOrder: next.targetOrder.filter((b) => b !== 'normal'),
        }
      : next;
    onChange({
      ...value,
      steps: value.steps.map((v, j) => (j === i ? clean : v)),
    });
  };
  return (
    <div className="space-y-5">
      <Choice
        label={qt('basis')}
        group="basis"
        value={value.basis}
        options={['raw', 'counted']}
        onChange={(basis) => onChange({ ...value, basis })}
      />
      <Notice>{qt('adjustmentHelp')}</Notice>
      {value.steps.map((s, i) => (
        <fieldset className="space-y-4 rounded-xl border p-4" key={s.id}>
          <legend>
            {qt('step')} {i + 1}
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice
              label={qt('stepKind')}
              group="stepKind"
              value={s.kind}
              options={['segment', 'offset']}
              onChange={(kind) =>
                step(i, {
                  ...s,
                  kind,
                  ...(kind === 'offset'
                    ? {
                        sourceMetric:
                          s.sourceMetric === 'work' ||
                          s.sourceMetric === 'overtime'
                            ? 'late_arrival'
                            : s.sourceMetric,
                        segmentMinutes: 1,
                        deductMinutesPerSegment: 1,
                        segmentMode: 'completed' as const,
                      }
                    : {}),
                })
              }
            />
            <Choice
              label={qt('sourceMetric')}
              group="metric"
              value={s.sourceMetric}
              options={
                s.kind === 'offset'
                  ? ['late_arrival', 'early_departure', 'public_holiday']
                  : [
                      'late_arrival',
                      'early_departure',
                      'work',
                      'overtime',
                      'public_holiday',
                    ]
              }
              onChange={(sourceMetric) => step(i, { ...s, sourceMetric })}
            />
            <NumberField
              label={qt('thresholdMinutes')}
              value={s.thresholdMinutes}
              onChange={(thresholdMinutes) =>
                step(i, { ...s, thresholdMinutes })
              }
            />
            <Toggle
              label={qt('excludeThreshold')}
              checked={s.excludeThreshold}
              onChange={(excludeThreshold) =>
                step(i, { ...s, excludeThreshold })
              }
            />
            {s.kind === 'segment' ? (
              <>
                <NumberField
                  label={qt('segmentMinutes')}
                  value={s.segmentMinutes}
                  min={1}
                  onChange={(segmentMinutes) =>
                    step(i, { ...s, segmentMinutes })
                  }
                />
                <Choice
                  label={qt('segmentMode')}
                  group="segmentMode"
                  options={['completed', 'started']}
                  value={s.segmentMode}
                  onChange={(segmentMode) => step(i, { ...s, segmentMode })}
                />
                <NumberField
                  label={qt('deductMinutesPerSegment')}
                  value={s.deductMinutesPerSegment}
                  min={0}
                  onChange={(deductMinutesPerSegment) =>
                    step(i, { ...s, deductMinutesPerSegment })
                  }
                />
              </>
            ) : (
              <Notice>{qt('offsetHelp')}</Notice>
            )}
            <Field label={qt('maximumDeduction')} hint={qt('optionalMaximum')}>
              <Input
                type="number"
                min={0}
                max={44640}
                step={1}
                value={s.maximumDeductionMinutes ?? ''}
                onChange={(e) =>
                  step(i, {
                    ...s,
                    maximumDeductionMinutes:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              />
            </Field>
          </div>
          <div className="space-y-3">
            <p className="font-medium">{qt('targetOrder')}</p>
            <div className="flex flex-wrap gap-3">
              {quantityBuckets
                .filter((b) => b !== 'normal' || !offsetsUnworked(s))
                .map((b) => (
                  <Toggle
                    key={b}
                    label={qt('bucket.' + b)}
                    checked={s.targetOrder.includes(b)}
                    onChange={(checked) =>
                      step(i, {
                        ...s,
                        targetOrder: checked
                          ? [...s.targetOrder, b]
                          : s.targetOrder.filter((x) => x !== b),
                      })
                    }
                  />
                ))}
            </div>
            <ol className="space-y-2">
              {s.targetOrder.map((b, j) => (
                <li className="flex items-center gap-3" key={b}>
                  <span>
                    {j + 1}. {qt('bucket.' + b)}
                  </span>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    disabled={j === 0}
                    onClick={() =>
                      step(i, {
                        ...s,
                        targetOrder: moveItem(s.targetOrder, j, -1),
                      })
                    }
                  >
                    {qt('up')}
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    disabled={j === s.targetOrder.length - 1}
                    onClick={() =>
                      step(i, {
                        ...s,
                        targetOrder: moveItem(s.targetOrder, j, 1),
                      })
                    }
                  >
                    {qt('down')}
                  </Button>
                </li>
              ))}
            </ol>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={i === 0}
              onClick={() =>
                onChange({ ...value, steps: moveItem(value.steps, i, -1) })
              }
            >
              {qt('up')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={i === value.steps.length - 1}
              onClick={() =>
                onChange({ ...value, steps: moveItem(value.steps, i, 1) })
              }
            >
              {qt('down')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                onChange({
                  ...value,
                  steps: value.steps.filter((_, j) => j !== i),
                })
              }
            >
              {qt('remove')}
            </Button>
          </div>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={value.steps.length >= maxSteps}
        onClick={() =>
          onChange({
            ...value,
            steps: [
              ...value.steps,
              {
                id: crypto.randomUUID(),
                kind: 'segment',
                sourceMetric: 'late_arrival',
                thresholdMinutes: 0,
                excludeThreshold: false,
                segmentMinutes: 1,
                segmentMode: 'completed',
                deductMinutesPerSegment: 1,
                maximumDeductionMinutes: null,
                targetOrder: [],
              },
            ],
          })
        }
      >
        {qt('addStep')}
      </Button>
      <h3 className="text-lg font-semibold">{qt('examples')}</h3>
      <Notice>{qt('examplesHelp')}</Notice>
      {value.examples.map((e, i) => (
        <fieldset className="space-y-4 rounded-xl border p-4" key={i}>
          <legend>
            {qt('example')} {i + 1}
          </legend>
          <Field label={qt('name')}>
            <Input
              required
              maxLength={100}
              value={e.name}
              onChange={(event) =>
                onChange({
                  ...value,
                  examples: value.examples.map((v, j) =>
                    j === i ? { ...v, name: event.target.value } : v
                  ),
                })
              }
            />
          </Field>
          <MetricFields
            label={qt('exampleInput')}
            value={e.input}
            onChange={(input) =>
              onChange({
                ...value,
                examples: value.examples.map((v, j) =>
                  j === i ? { ...v, input } : v
                ),
              })
            }
          />
          <BucketFields
            label={qt('expectedRemaining')}
            value={e.expectedRemaining}
            onChange={(expectedRemaining) =>
              onChange({
                ...value,
                examples: value.examples.map((v, j) =>
                  j === i ? { ...v, expectedRemaining } : v
                ),
              })
            }
          />
          <div className="grid grid-cols-2 gap-4">
            <NumberField
              label={qt('expectedDeducted')}
              value={e.expectedDeductedMinutes}
              onChange={(expectedDeductedMinutes) =>
                onChange({
                  ...value,
                  examples: value.examples.map((v, j) =>
                    j === i ? { ...v, expectedDeductedMinutes } : v
                  ),
                })
              }
            />
            <NumberField
              label={qt('expectedUnapplied')}
              max={10000000000}
              value={e.expectedUnappliedMinutes}
              onChange={(expectedUnappliedMinutes) =>
                onChange({
                  ...value,
                  examples: value.examples.map((v, j) =>
                    j === i ? { ...v, expectedUnappliedMinutes } : v
                  ),
                })
              }
            />
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onChange({
                ...value,
                examples: value.examples.filter((_, j) => i !== j),
              })
            }
          >
            {qt('remove')}
          </Button>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={value.examples.length >= maxExamples}
        onClick={() =>
          onChange({
            ...value,
            examples: [
              ...value.examples,
              {
                name: '',
                input: zeroMetrics(),
                expectedRemaining: zeroBuckets(),
                expectedDeductedMinutes: 0,
                expectedUnappliedMinutes: 0,
              },
            ],
          })
        }
      >
        {qt('addExample')}
      </Button>
    </div>
  );
}
