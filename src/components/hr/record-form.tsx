import { useForm } from '@tanstack/react-form';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';

import { TextField } from '@/components/form-field';
import { ChoiceField, type ChoiceLabels } from '@/components/hr/choice-field';
import {
  LocationPicker,
  type LocationPickerLabels,
  type LocationValue,
} from '@/components/hr/location-picker';
import {
  PersonCombobox,
  type PersonOption,
} from '@/components/hr/person-combobox';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export type FormField = {
  name: string;
  label: string;
  type?: string;
  value?: string;
  required?: boolean;
  disabled?: boolean;
  options?: PersonOption[];
  searchPlaceholder?: string;
  searchEmpty?: string;
  searchLimit?: string;
  help?: string;
  wide?: boolean;
  min?: string;
  max?: string;
  step?: string;
  inputMode?: 'numeric' | 'decimal';
  quickValues?: { value: string; label: string }[];
  clearValueLabel?: string;
  endOfDaySelectedLabel?: string;
  /** type 'location': the value is JSON {address, latitude, longitude}. */
  locationLabels?: LocationPickerLabels;
};

export const encodeLocation = (value: LocationValue) => JSON.stringify(value);
export function decodeLocation(raw: string | undefined): LocationValue {
  try {
    const v = JSON.parse(raw || '{}');
    return {
      address: String(v.address ?? ''),
      latitude: String(v.latitude ?? ''),
      longitude: String(v.longitude ?? ''),
    };
  } catch {
    return { address: '', latitude: '', longitude: '' };
  }
}
export type FormSpec = {
  title: string;
  description?: string;
  fields: FormField[];
  submitLabel?: string;
  inspectLabel?: string;
  onInspect?: (values: Record<string, string>) => void;
  onSubmit: (values: Record<string, string>) => Promise<void>;
};
export function RecordForm({
  spec,
  onClose,
  saveLabel,
  cancelLabel,
  requiredLabel,
  choiceLabels,
}: {
  spec: FormSpec;
  onClose: () => void;
  saveLabel: string;
  cancelLabel: string;
  requiredLabel: string;
  choiceLabels: ChoiceLabels;
}) {
  const defaults = Object.fromEntries(
    spec.fields.map((f) => [f.name, f.value ?? ''])
  );
  const shape = Object.fromEntries(
    spec.fields.map((f) => [
      f.name,
      f.required ? z.string().min(1, requiredLabel) : z.string(),
    ])
  );
  const form = useForm({
    defaultValues: defaults,
    validators: { onSubmit: z.object(shape) },
    onSubmit: async ({ value }) => {
      await spec.onSubmit(value);
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="hr-dialog max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{spec.title}</DialogTitle>
          {spec.description && (
            <DialogDescription>{spec.description}</DialogDescription>
          )}
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit().catch(() => {});
          }}
          className="space-y-5"
        >
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
            {spec.fields.map((f) => (
              <div key={f.name} className={f.wide ? 'sm:col-span-2' : ''}>
                <form.Field name={f.name}>
                  {(field) =>
                    f.options && f.name === 'personId' ? (
                      <Field>
                        <FieldLabel htmlFor={f.name}>
                          {f.label}
                          {f.required && <span aria-hidden="true"> *</span>}
                        </FieldLabel>
                        <PersonCombobox
                          id={f.name}
                          label={f.label}
                          value={field.state.value}
                          onChange={field.handleChange}
                          onBlur={field.handleBlur}
                          options={f.options}
                          disabled={f.disabled}
                          required={f.required}
                          placeholder={f.searchPlaceholder ?? f.label}
                          emptyText={f.searchEmpty ?? '—'}
                          limitText={f.searchLimit ?? '…'}
                        />
                        {field.state.meta.errors.length > 0 && (
                          <p className="text-destructive text-sm">
                            {requiredLabel}
                          </p>
                        )}
                      </Field>
                    ) : f.options ? (
                      <Field>
                        <FieldLabel htmlFor={f.name}>
                          {f.label}
                          {f.required && <span aria-hidden="true"> *</span>}
                        </FieldLabel>
                        <ChoiceField
                          id={f.name}
                          label={f.label}
                          value={field.state.value}
                          onChange={field.handleChange}
                          onBlur={field.handleBlur}
                          options={f.options!}
                          disabled={f.disabled}
                          required={f.required}
                          labels={choiceLabels}
                        />
                        {field.state.meta.errors.length > 0 && (
                          <p className="text-destructive text-sm">
                            {requiredLabel}
                          </p>
                        )}
                      </Field>
                    ) : f.type === 'location' && f.locationLabels ? (
                      <LocationPicker
                        value={decodeLocation(field.state.value)}
                        onChange={(v) => field.handleChange(encodeLocation(v))}
                        labels={f.locationLabels}
                        disabled={f.disabled}
                      />
                    ) : f.type === 'textarea' ? (
                      <Field>
                        <FieldLabel htmlFor={f.name}>{f.label}</FieldLabel>
                        <Textarea
                          id={f.name}
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          required={f.required}
                          disabled={f.disabled}
                        />
                      </Field>
                    ) : ['number', 'date', 'time'].includes(f.type ?? '') ? (
                      <Field>
                        <FieldLabel htmlFor={f.name}>
                          {f.label}
                          {f.required && <span aria-hidden="true"> *</span>}
                        </FieldLabel>
                        <Input
                          className="h-11 min-w-0 text-base sm:h-10 sm:text-sm"
                          id={f.name}
                          name={f.name}
                          aria-label={f.label}
                          aria-describedby={
                            field.state.value === '24:00'
                              ? f.name + '-end-of-day'
                              : undefined
                          }
                          aria-invalid={
                            field.state.meta.errors.length > 0 || undefined
                          }
                          type={f.type}
                          inputMode={
                            f.inputMode ??
                            (f.type === 'number'
                              ? f.step === '1'
                                ? 'numeric'
                                : 'decimal'
                              : f.type === 'time'
                                ? 'numeric'
                                : undefined)
                          }
                          min={f.min ?? (f.type === 'number' ? '0' : undefined)}
                          max={f.max}
                          step={
                            f.step ??
                            (f.type === 'time'
                              ? '60'
                              : f.type === 'number'
                                ? '0.01'
                                : undefined)
                          }
                          value={
                            f.type === 'time' && field.state.value === '24:00'
                              ? ''
                              : field.state.value
                          }
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          required={f.required}
                          disabled={f.disabled}
                        />
                        {(f.quickValues?.length || f.clearValueLabel) && (
                          <div className="flex flex-wrap gap-2">
                            {f.quickValues?.map((option) => (
                              <Button
                                key={option.value}
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={f.disabled}
                                aria-pressed={
                                  field.state.value === option.value
                                }
                                onClick={() => {
                                  field.handleChange(option.value);
                                  field.handleBlur();
                                }}
                                className={
                                  'min-h-10 px-3 ' +
                                  (field.state.value === option.value
                                    ? 'border-primary bg-accent text-primary'
                                    : 'text-muted-foreground')
                                }
                              >
                                {option.label}
                              </Button>
                            ))}
                            {f.clearValueLabel && field.state.value && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="min-h-10"
                                disabled={f.disabled}
                                onClick={() => {
                                  field.handleChange('');
                                  field.handleBlur();
                                }}
                              >
                                {f.clearValueLabel}
                              </Button>
                            )}
                          </div>
                        )}
                        {f.type === 'time' && field.state.value === '24:00' && (
                          <p
                            id={f.name + '-end-of-day'}
                            role="status"
                            className="text-primary text-xs"
                          >
                            {f.endOfDaySelectedLabel}
                          </p>
                        )}
                        {field.state.meta.errors.length > 0 && (
                          <p className="text-destructive text-sm">
                            {requiredLabel}
                          </p>
                        )}
                      </Field>
                    ) : (
                      <TextField
                        field={field}
                        label={f.label + (f.required ? ' *' : '')}
                        type={f.type}
                        required={f.required}
                        disabled={f.disabled}
                      />
                    )
                  }
                </form.Field>
                {f.help && (
                  <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
                    {f.help}
                  </p>
                )}
              </div>
            ))}
          </div>
          <form.Subscribe
            selector={(s) => [s.isSubmitting, s.isValid] as const}
          >
            {([busy]) => (
              <div className="flex justify-end gap-2 border-t pt-4">
                {spec.onInspect && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => spec.onInspect?.(form.state.values)}
                  >
                    {spec.inspectLabel}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={onClose}
                >
                  {cancelLabel}
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy && <Loader2 className="animate-spin" />}
                  {spec.submitLabel ?? saveLabel}
                </Button>
              </div>
            )}
          </form.Subscribe>
        </form>
      </DialogContent>
    </Dialog>
  );
}
