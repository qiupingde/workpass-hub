import { useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';

import { signOut, useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { apiPost } from '@/lib/api-client';
import { safeInternalPath } from '@/lib/redirect';
import { m } from '@/paraglide/messages.js';
import { localizeHref } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

// Staff accounts are created by an administrator with a one-time initial
// password. HR requests answer 403 staff_password_change_required until the
// user replaces it here (the API client sends them to this page).
const text = (key: string) => tDynamic('hr.employeeLogin.' + key);

function ChangePasswordPage() {
  const session = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const callbackUrl =
    typeof window === 'undefined'
      ? null
      : safeInternalPath(
          new URLSearchParams(window.location.search).get('callbackUrl')
        );

  const submit = async () => {
    setError('');
    if (next.length < 12 || next.length > 128 || next === current) {
      setError(text('newPasswordRule'));
      return;
    }
    if (next !== confirm) {
      setError(m['common.sign.password_mismatch']());
      return;
    }
    setPending(true);
    try {
      await apiPost('/api/hr/staff-password', {
        currentPassword: current,
        newPassword: next,
      });
      window.location.assign(
        callbackUrl && !callbackUrl.includes('change-password')
          ? callbackUrl
          : localizeHref('/hr')
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : m['common.request_failed']());
      setPending(false);
    }
  };

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{text('initialPasswordTitle')}</CardTitle>
          <p className="text-muted-foreground text-sm leading-6">
            {tDynamic('hr.staffAccount.changeHelp')}
          </p>
          {session.data?.user?.email && (
            <p className="font-mono text-sm break-all">
              {session.data.user.email}
            </p>
          )}
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <fieldset disabled={pending} className="grid gap-4">
              <label className="grid gap-2 text-sm">
                <span>{text('currentPassword')}</span>
                <Input
                  name="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm">
                <span>{m['common.sign.new_password_title']()}</span>
                <Input
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
              </label>
              <p className="text-muted-foreground text-xs leading-5">
                {text('newPasswordRule')}
              </p>
              <label className="grid gap-2 text-sm">
                <span>{m['common.sign.confirm_password_title']()}</span>
                <Input
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
              <Button type="submit">
                {pending ? tDynamic('hr.loading') : text('changePassword')}
              </Button>
            </fieldset>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                void signOut().finally(() =>
                  window.location.replace(localizeHref('/sign-in'))
                );
              }}
            >
              {text('backToSignIn')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export const Route = createFileRoute('/(auth)/change-password')({
  component: ChangePasswordPage,
});
