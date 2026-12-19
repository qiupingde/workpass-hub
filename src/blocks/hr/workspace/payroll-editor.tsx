import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { Loader2, Plus, X } from 'lucide-react';
import { z } from 'zod';

import type { HrPayroll } from '@/config/db/hr-operations-schema';
import { type HrPerson } from '@/config/hr/types';
import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { TextField } from '@/components/form-field';
import { ChoiceField } from '@/components/hr/choice-field';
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
import { Input } from '@/components/ui/input';

import { cents, choiceLabels, decimal, money, t, today } from './helpers';
import { Row } from './types';

export function PayrollEditor({
  payroll,
  personId,
  people,
  personOptions,
  onClose,
  onSave,
}: {
  payroll: HrPayroll | null;
  personId: string;
  people: HrPerson[];
  personOptions: PersonOption[];
  onClose: () => void;
  onSave: (v: Record<string, unknown>) => Promise<void>;
}) {
  let initial: {
    type: 'earning' | 'deduction';
    label: string;
    amount: string;
    labelTranslations?: Partial<Record<AppLocale, string>>;
  }[] = [];
  try {
    initial = JSON.parse(
      String((payroll as unknown as Row | null)?.linesJson || '[]')
    ).map(
      (l: {
        type: 'earning' | 'deduction';
        label: string;
        amountCents: number;
        labelTranslations?: Partial<Record<AppLocale, string>>;
      }) => ({ ...l, amount: decimal(l.amountCents) })
    );
  } catch {}
  if (!initial.length)
    initial = [
      {
        type: 'earning',
        label: t('field.basicSalary'),
        amount: payroll ? decimal(payroll.grossCents) : '',
      },
      ...(payroll?.otherDeductionsCents
        ? [
            {
              type: 'deduction' as const,
              label: t('field.otherDeductions'),
              amount: decimal(payroll.otherDeductionsCents),
            },
          ]
        : []),
    ];
  const [lines, setLines] = useState(initial);
  const [lineError, setLineError] = useState('');
  const form = useForm({
    defaultValues: {
      personId: payroll?.personId ?? personId,
      period: payroll?.period ?? today().slice(0, 7),
      notes: payroll?.notes ?? '',
    },
    validators: {
      onSubmit: z.object({
        personId: z.string().min(1, t('required')),
        period: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, t('validation.month')),
        notes: z.string(),
      }),
    },
    onSubmit: async ({ value }) => {
      const parsed = z
        .array(
          z.object({
            type: z.enum(['earning', 'deduction']),
            label: z.string().min(1),
            amountCents: z.number().int().nonnegative(),
            labelTranslations: z.partialRecord(
              z.enum(supportedLocales),
              z.string().trim().min(1).max(120)
            ),
          })
        )
        .min(1)
        .safeParse(
          lines.map((l) => ({
            type: l.type,
            label: l.label.trim(),
            amountCents: cents(l.amount),
            labelTranslations: Object.fromEntries(
              Object.entries(l.labelTranslations ?? {})
                .map(([key, value]) => [key, value.trim()])
                .filter(([, value]) => value)
            ),
          }))
        );
      if (!parsed.success || lines.some((l) => !l.amount)) {
        setLineError(t('completeLines'));
        return;
      }
      setLineError('');
      await onSave({
        ...value,
        lines: parsed.data,
        labelTranslationFormat: 'v1',
      });
    },
  });
  const change = (i: number, patch: Partial<(typeof lines)[number]>) =>
    setLines((old) => old.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="hr-dialog max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t(payroll ? 'editPayroll' : 'newPayroll')}</DialogTitle>
          <DialogDescription>{t('payrollHelp')}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit().catch(() => {});
          }}
          className="space-y-5"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <form.Field name="personId">
              {(field) => (
                <div className="space-y-2 text-sm">
                  <span>{t('field.personId')}</span>
                  <PersonCombobox
                    label={t('field.personId')}
                    value={field.state.value}
                    onChange={field.handleChange}
                    disabled={!!payroll}
                    required
                    options={personOptions}
                    placeholder={t('personSearch')}
                    emptyText={t('personSearchEmpty')}
                    limitText={t('personSearchLimit')}
                  />
                </div>
              )}
            </form.Field>
            <form.Field name="period">
              {(field) => (
                <TextField
                  field={field}
                  label={t('field.period')}
                  type="month"
                  required
                  disabled={!!payroll}
                />
              )}
            </form.Field>
          </div>
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">{t('payrollLines')}</h3>
            {lines.map((l, i) => (
              <div key={i} className="space-y-2">
                <div className="grid grid-cols-[minmax(0,1fr)_80px_28px] items-center gap-2 sm:grid-cols-[172px_minmax(0,1fr)_100px_28px]">
                  <div className="col-span-3 sm:col-span-1">
                    <ChoiceField
                      label={t('field.lineType')}
                      value={l.type}
                      required
                      options={['earning', 'deduction'].map((type) => ({
                        value: type,
                        label: t('line.' + type),
                      }))}
                      onChange={(type) =>
                        setLines((old) =>
                          old.map((line, j) =>
                            j === i
                              ? {
                                  ...line,
                                  type: type as 'earning' | 'deduction',
                                }
                              : line
                          )
                        )
                      }
                      labels={choiceLabels()}
                    />
                  </div>
                  <Input
                    aria-label={t('field.lineLabel')}
                    placeholder={t('field.lineLabel')}
                    value={l.label}
                    onChange={(e) => change(i, { label: e.target.value })}
                    required
                  />
                  <Input
                    aria-label={t('field.amount')}
                    type="number"
                    step="0.01"
                    min="0"
                    value={l.amount}
                    onChange={(e) => change(i, { amount: e.target.value })}
                    required
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    size="icon-sm"
                    disabled={lines.length === 1}
                    aria-label={t('removeLine')}
                    onClick={() =>
                      setLines((old) => old.filter((_, j) => j !== i))
                    }
                  >
                    <X />
                  </Button>
                </div>
                <details className="rounded border p-3">
                  <summary>
                    {t('tenant_templates.unit_name_translations')}
                  </summary>
                  <p className="text-muted-foreground text-sm">
                    {t('legacyPayroll.translationHelp')}
                  </p>
                  <div className="grid gap-3 md:grid-cols-2">
                    {supportedLocales.map((locale) => (
                      <label key={locale} className="text-sm">
                        {localeNames[locale]}
                        <Input
                          maxLength={120}
                          value={l.labelTranslations?.[locale] ?? ''}
                          onChange={(event) =>
                            change(i, {
                              labelTranslations: {
                                ...l.labelTranslations,
                                [locale]: event.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </details>
              </div>
            ))}
            {lineError && (
              <p className="text-destructive text-sm">{lineError}</p>
            )}
            <Button
              variant="outline"
              type="button"
              onClick={() =>
                setLines((old) => [
                  ...old,
                  { type: 'earning', label: '', amount: '' },
                ])
              }
            >
              <Plus />
              {t('addLine')}
            </Button>
            <p className="text-muted-foreground text-xs">
              {t('lineAdvanceHelp')}
            </p>
          </div>
          <div className="bg-accent flex flex-wrap gap-6 rounded-lg p-4 text-sm">
            <span>
              {t('field.gross')}:{' '}
              <strong>
                {money(
                  lines
                    .filter((l) => l.type === 'earning')
                    .reduce((n, l) => n + cents(l.amount), 0)
                )}
              </strong>
            </span>
            <span>
              {t('field.otherDeductions')}:{' '}
              <strong>
                {money(
                  lines
                    .filter((l) => l.type === 'deduction')
                    .reduce((n, l) => n + cents(l.amount), 0)
                )}
              </strong>
            </span>
          </div>
          <form.Field name="notes">
            {(field) => <TextField field={field} label={t('field.notes')} />}
          </form.Field>
          <form.Subscribe selector={(s) => s.isSubmitting}>
            {(busy) => (
              <div className="flex justify-end gap-2 border-t pt-4">
                <Button variant="outline" type="button" onClick={onClose}>
                  {t('cancel')}
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy && <Loader2 className="animate-spin" />}
                  {t('save')}
                </Button>
              </div>
            )}
          </form.Subscribe>
        </form>
      </DialogContent>
    </Dialog>
  );
}
