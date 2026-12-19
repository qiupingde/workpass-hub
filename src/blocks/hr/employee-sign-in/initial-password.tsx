import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { signOut } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import { ErrorNotice } from '../leave-workspace/common';

const text = (key: string) => tDynamic('hr.employeeLogin.' + key);

type PasswordStep = { required: boolean; companyId: string | null };
const validCompanyId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length >= 1 &&
  value.length <= 100 &&
  value.trim() === value &&
  !/[\u0000-\u0020\u007f]/.test(value);

// This URL state is a company selector, never an authentication credential.
// The password endpoint still validates the authenticated employee and host.
export function readEmployeePasswordStep(search: string): PasswordStep {
  const params = new URLSearchParams(search);
  const steps = params.getAll('employeePassword');
  const companies = params.getAll('employeePasswordCompany');
  return {
    required: steps.length > 0 || companies.length > 0,
    companyId:
      steps.length === 1 &&
      steps[0] === '1' &&
      companies.length === 1 &&
      validCompanyId(companies[0])
        ? companies[0]
        : null,
  };
}

export function employeePasswordStepPath(href: string, step: PasswordStep) {
  const url = new URL(href);
  url.searchParams.delete('employeePassword');
  url.searchParams.delete('employeePasswordCompany');
  if (step.required) {
    url.searchParams.set('employeePassword', '1');
    if (validCompanyId(step.companyId))
      url.searchParams.set('employeePasswordCompany', step.companyId);
  }
  return url.pathname + url.search + url.hash;
}

export function passwordCompanyForBinding(
  companyId: string | null,
  binding: { bound: boolean; companyId: string | null }
) {
  if (!validCompanyId(companyId)) return null;
  return binding.bound && binding.companyId !== companyId ? null : companyId;
}

export async function changeInitialEmployeePassword(
  companyId: string | null,
  currentPassword: string,
  newPassword: string,
  post: (
    url: string,
    body: { companyId: string; currentPassword: string; newPassword: string }
  ) => Promise<{ companyId: string }> = apiPost
) {
  if (!validCompanyId(companyId))
    throw new Error(tDynamic('hr.api.text.c805ed17961127d0'));
  const result = await post('/api/hr/mobile/change-password', {
    companyId,
    currentPassword,
    newPassword,
  });
  if (result.companyId !== companyId)
    throw new Error(tDynamic('common.request_failed'));
  return result;
}

export function InitialEmployeePassword({
  companyId,
  disabled = false,
  onBusy,
  onComplete,
}: {
  companyId: string | null;
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onComplete: (companyId: string) => void;
}) {
  const [error, setError] = useState<Error | null>(null);
  const [leaving, setLeaving] = useState(false);
  const form = useForm({
    defaultValues: {
      employeeCurrentPassword: '',
      employeeNewPassword: '',
      employeeConfirmPassword: '',
    },
    validators: {
      onSubmit: z
        .object({
          employeeCurrentPassword: z
            .string()
            .min(1, tDynamic('hr.attendance.required'))
            .max(128, tDynamic('hr.api.text.c805ed17961127d0')),
          employeeNewPassword: z
            .string()
            .min(12, text('newPasswordRule'))
            .max(128, text('newPasswordRule')),
          employeeConfirmPassword: z
            .string()
            .min(1, tDynamic('hr.attendance.required')),
        })
        .refine(
          (value) =>
            value.employeeNewPassword === value.employeeConfirmPassword,
          {
            path: ['employeeConfirmPassword'],
            message: m['common.sign.password_mismatch'](),
          }
        )
        .refine(
          (value) =>
            value.employeeNewPassword !== value.employeeCurrentPassword,
          {
            path: ['employeeNewPassword'],
            message: text('newPasswordRule'),
          }
        ),
    },
    onSubmit: async ({ value }) => {
      setError(null);
      if (disabled || !validCompanyId(companyId)) {
        setError(new Error(tDynamic('hr.api.text.c805ed17961127d0')));
        return;
      }
      onBusy(true);
      try {
        const result = await changeInitialEmployeePassword(
          companyId,
          value.employeeCurrentPassword,
          value.employeeNewPassword
        );
        form.reset();
        window.history.replaceState(
          window.history.state,
          '',
          employeePasswordStepPath(window.location.href, {
            required: false,
            companyId: null,
          })
        );
        onComplete(result.companyId);
      } catch (failure) {
        setError(
          failure instanceof Error
            ? failure
            : new Error(m['common.request_failed']())
        );
        onBusy(false);
      }
    },
  });
  const leave = async () => {
    setLeaving(true);
    onBusy(true);
    setError(null);
    try {
      const result = await signOut();
      if (result.error)
        throw new Error(result.error.message || m['common.request_failed']());
      window.location.replace(
        employeePasswordStepPath(window.location.href, {
          required: false,
          companyId: null,
        })
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure
          : new Error(m['common.request_failed']())
      );
      setLeaving(false);
      onBusy(false);
    }
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <p className="text-muted-foreground text-sm leading-6">
        {text('initialPasswordHelp')}
      </p>
      <ErrorNotice
        error={
          error ||
          (!disabled && !validCompanyId(companyId)
            ? new Error(tDynamic('hr.api.text.c805ed17961127d0'))
            : null)
        }
      />
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(pending) => (
          <>
            {validCompanyId(companyId) && (
              <fieldset
                disabled={pending || leaving || disabled}
                className="min-w-0 space-y-4"
              >
                <form.Field name="employeeCurrentPassword">
                  {(field) => (
                    <TextField
                      field={field}
                      label={text('currentPassword')}
                      type="password"
                      autoComplete="current-password"
                      required
                    />
                  )}
                </form.Field>
                <form.Field name="employeeNewPassword">
                  {(field) => (
                    <TextField
                      field={field}
                      label={m['common.sign.new_password_title']()}
                      type="password"
                      autoComplete="new-password"
                      required
                    />
                  )}
                </form.Field>
                <p className="text-muted-foreground text-xs leading-5">
                  {text('newPasswordRule')}
                </p>
                <form.Field name="employeeConfirmPassword">
                  {(field) => (
                    <TextField
                      field={field}
                      label={m['common.sign.confirm_password_title']()}
                      type="password"
                      autoComplete="new-password"
                      required
                    />
                  )}
                </form.Field>
                <Button
                  type="submit"
                  className="h-auto min-h-9 w-full py-2 whitespace-normal"
                >
                  {pending ? tDynamic('hr.loading') : text('changePassword')}
                </Button>
              </fieldset>
            )}
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full whitespace-normal"
              disabled={pending || leaving}
              onClick={() => void leave()}
            >
              {text('backToSignIn')}
            </Button>
          </>
        )}
      </form.Subscribe>
    </form>
  );
}
