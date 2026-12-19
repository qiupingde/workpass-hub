import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantityBuckets,
  WorkQuantityFraction,
  WorkQuantityRichMetrics,
} from '@/config/hr/work-quantities';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { Field, NumberField, qt } from './common';
import { quantityBuckets } from './editor-model';

export function FractionFields({
  value,
  onChange,
  label,
}: {
  value: WorkQuantityFraction;
  onChange: (v: WorkQuantityFraction) => void;
  label: string;
}) {
  return (
    <fieldset className="space-y-2 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          label={qt('numerator')}
          max={1000000000}
          value={value.numerator}
          onChange={(v) => onChange({ ...value, numerator: v })}
        />
        <NumberField
          label={qt('denominator')}
          max={1000000}
          value={value.denominator}
          min={1}
          onChange={(v) => onChange({ ...value, denominator: v })}
        />
      </div>
    </fieldset>
  );
}
export function BucketFields({
  value,
  onChange,
  label,
}: {
  value: WorkQuantityBuckets;
  onChange: (v: WorkQuantityBuckets) => void;
  label: string;
}) {
  return (
    <fieldset className="space-y-3 rounded-md border p-3">
      <legend className="px-1 font-medium">{label}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {quantityBuckets.map((key) => (
          <NumberField
            key={key}
            label={qt('bucket.' + key) + ' · ' + qt('minutes')}
            value={value[key]}
            onChange={(v) => onChange({ ...value, [key]: v })}
          />
        ))}
      </div>
    </fieldset>
  );
}
export function MetricFields({
  value,
  onChange,
  label,
}: {
  value: WorkQuantityRichMetrics;
  onChange: (v: WorkQuantityRichMetrics) => void;
  label: string;
}) {
  return (
    <div className="space-y-3">
      <BucketFields
        label={label}
        value={value.buckets}
        onChange={(v) => onChange({ ...value, buckets: v })}
      />
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          label={qt('metric.late_arrival')}
          value={value.lateArrivalMinutes}
          onChange={(v) => onChange({ ...value, lateArrivalMinutes: v })}
        />
        <NumberField
          label={qt('metric.early_departure')}
          value={value.earlyDepartureMinutes}
          onChange={(v) => onChange({ ...value, earlyDepartureMinutes: v })}
        />
      </div>
    </div>
  );
}
type Definition =
  | WorkQuantityAdjustmentDefinition
  | WorkQuantityAllowanceDefinition;
export function DefinitionHeader<T extends Definition>({
  value,
  onChange,
  existing,
}: {
  value: T;
  onChange: (v: T) => void;
  existing: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={qt('code')}>
          <Input
            value={value.code}
            required
            pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,39}"
            maxLength={40}
            disabled={existing}
            onChange={(e) => onChange({ ...value, code: e.target.value })}
          />
        </Field>
        <Field label={qt('name')}>
          <Input
            required
            maxLength={100}
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
          />
        </Field>
        <Field label={qt('effectiveFrom')}>
          <Input
            type="date"
            required
            min="2000-01-01"
            max="2199-12-31"
            value={value.effectiveFrom}
            onChange={(e) =>
              onChange({ ...value, effectiveFrom: e.target.value })
            }
          />
        </Field>
        <Field label={qt('effectiveUntil')} hint={qt('optionalEnd')}>
          <Input
            type="date"
            min={value.effectiveFrom}
            max="2199-12-31"
            value={value.effectiveUntil ?? ''}
            onChange={(e) =>
              onChange({ ...value, effectiveUntil: e.target.value || null })
            }
          />
        </Field>
      </div>
      <Field label={qt('applicabilityNote')} hint={qt('applicabilityHelp')}>
        <Textarea
          maxLength={2000}
          value={value.applicabilityNote}
          onChange={(e) =>
            onChange({ ...value, applicabilityNote: e.target.value })
          }
        />
      </Field>
    </div>
  );
}
