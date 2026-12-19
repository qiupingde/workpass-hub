import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import type { BeneficiaryView, SubmitBankCommand } from './types';

export function BeneficiaryForm({
  personId,
  slot,
  row,
  busy,
  submit,
}: {
  personId: string;
  slot: 1 | 2;
  row?: BeneficiaryView;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [error, setError] = useState('');
  const required = m['hr.bankExport.required']();
  const form = useForm({
    defaultValues: {
      bankBic: row?.bankBic || '',
      accountName: row?.accountName || '',
      bankAccount: '',
    },
    validators: {
      onSubmit: z.object({
        bankBic: z.string().trim().min(1, required).max(20),
        accountName: z.string().trim().min(1, required).max(140),
        bankAccount: z.string().max(80),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      if (!row && !value.bankAccount.trim()) {
        setError(m['hr.bankExport.accountRequired']());
        return;
      }
      try {
        await submit({
          action: 'beneficiary.save',
          personId,
          slot,
          ...(row ? { id: row.id, version: row.version } : {}),
          bankBic: value.bankBic.trim(),
          accountName: value.accountName.trim(),
          ...(value.bankAccount.trim()
            ? { bankAccount: value.bankAccount.trim() }
            : {}),
        });
        form.setFieldValue('bankAccount', '');
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : required);
      }
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <form.Field name="accountName">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.beneficiaryName']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="bankBic">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.beneficiaryBic']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <div className="space-y-2 sm:col-span-2">
          <form.Field name="bankAccount">
            {(field) => (
              <TextField
                field={field}
                label={m['hr.bankExport.beneficiaryAccount']()}
                placeholder={row ? m['hr.bankExport.keepAccount']() : ''}
                autoComplete="off"
                required={!row}
                disabled={busy}
              />
            )}
          </form.Field>
          {row && (
            <p className="text-muted-foreground text-xs">
              {m['hr.bankExport.currentAccount']()} {row.accountMasked}
            </p>
          )}
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        {m['hr.bankExport.beneficiaryHelp']()}
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {m['hr.bankExport.saveBeneficiary']()}
      </Button>
    </form>
  );
}
