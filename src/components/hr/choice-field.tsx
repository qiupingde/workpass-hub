import {
  PersonCombobox,
  type PersonOption,
} from '@/components/hr/person-combobox';
import { Button } from '@/components/ui/button';

export type ChoiceLabels = {
  placeholder: string;
  emptyText: string;
  limitText: string;
  clearLabel: string;
};

/** Short choices are visible in one click. Large lists open only when searching. */
export function ChoiceField({
  value,
  onChange,
  options,
  label,
  id,
  disabled = false,
  required = false,
  onBlur,
  labels,
  inlineLimit = 5,
}: {
  value: string;
  onChange: (value: string) => void;
  options: PersonOption[];
  label: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  onBlur?: () => void;
  labels: ChoiceLabels;
  inlineLimit?: number;
}) {
  const choices =
    !required && !options.some((o) => o.value === '')
      ? [{ value: '', label: labels.clearLabel }, ...options]
      : options;
  if (choices.length > inlineLimit)
    return (
      <PersonCombobox
        id={id}
        label={label}
        value={value}
        onChange={onChange}
        options={choices}
        disabled={disabled}
        required={required}
        onBlur={onBlur}
        placeholder={labels.placeholder}
        emptyText={labels.emptyText}
        limitText={labels.limitText}
      />
    );
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={label}
      aria-required={required}
      className="flex flex-wrap gap-2"
      onBlur={onBlur}
    >
      {choices.map((option, index) => (
        <Button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          tabIndex={
            value === option.value ||
            (!choices.some((o) => o.value === value) && index === 0)
              ? 0
              : -1
          }
          variant="outline"
          disabled={disabled}
          className={
            'h-auto min-h-9 px-3 py-2 text-xs whitespace-normal ' +
            (value === option.value
              ? 'border-primary bg-accent text-primary ring-primary/20 ring-1'
              : 'text-muted-foreground')
          }
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            if (
              ![
                'ArrowLeft',
                'ArrowRight',
                'ArrowUp',
                'ArrowDown',
                'Home',
                'End',
              ].includes(event.key)
            )
              return;
            event.preventDefault();
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? choices.length - 1
                  : (index +
                      (['ArrowRight', 'ArrowDown'].includes(event.key)
                        ? 1
                        : -1) +
                      choices.length) %
                    choices.length;
            onChange(choices[next].value);
            const controls =
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                '[role="radio"]'
              );
            controls?.[next]?.focus();
          }}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}
