import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import { ErrorNotice } from '../leave-workspace/common';

export function EmployeeCredentials({
  disabled,
  onSubmit,
}: {
  disabled: boolean;
  onSubmit: (value: {
    employeeNumber: string;
    password: string;
  }) => Promise<void>;
}) {
  const [error, setError] = useState<Error | null>(null);
  const form = useForm({
    defaultValues: { employeeNumber: '', employeePassword: '' },
    validators: {
      onSubmit: z.object({
        employeeNumber: z
          .string()
          .trim()
          .min(1, tDynamic('hr.attendance.required'))
          .max(80, tDynamic('hr.api.text.c805ed17961127d0')),
        employeePassword: z
          .string()
          .min(1, tDynamic('hr.attendance.required'))
          .max(128, tDynamic('hr.api.text.c805ed17961127d0')),
      }),
    },
    onSubmit: async ({ value }) => {
      if (disabled) return;
      setError(null);
      try {
        await onSubmit({
          employeeNumber: value.employeeNumber.trim(),
          password: value.employeePassword,
        });
        form.reset();
      } catch (failure) {
        setError(
          failure instanceof Error
            ? failure
            : new Error(m['common.request_failed']())
        );
      }
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      className="space-y-4"
    >
      <p className="text-muted-foreground text-sm leading-6">
        {tDynamic('hr.employeeLogin.employeeHelp')}
      </p>
      <ErrorNotice error={error} />
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(pending) => (
          <fieldset
            disabled={disabled || pending}
            className="min-w-0 space-y-4"
          >
            <form.Field name="employeeNumber">
              {(field) => (
                <TextField
                  field={field}
                  label={tDynamic('hr.employee_access.employee_number')}
                  autoComplete="username"
                  required
                />
              )}
            </form.Field>
            <form.Field name="employeePassword">
              {(field) => (
                <TextField
                  field={field}
                  label={m['common.sign.password_title']()}
                  type="password"
                  autoComplete="current-password"
                  required
                />
              )}
            </form.Field>
            <Button
              type="submit"
              className="h-auto min-h-9 w-full py-2 whitespace-normal"
            >
              {pending
                ? tDynamic('hr.loading')
                : m['common.sign.sign_in_title']()}
            </Button>
          </fieldset>
        )}
      </form.Subscribe>
    </form>
  );
}
