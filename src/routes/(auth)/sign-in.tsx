import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { authClient, signIn, useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { Link, useCurrentLocale, useRouter } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { resolveAfterAuthUrl, safeInternalPath } from '@/lib/redirect';
import { m } from '@/paraglide/messages.js';
import { localizeHref } from '@/paraglide/runtime.js';
import { usePublicConfig } from '@/hooks/use-public-config';
import { EmployeeSignIn } from '@/blocks/hr/employee-sign-in';
import { centralAuthEntryUrl } from '@/blocks/hr/employee-sign-in/central-auth-entry';
import { domainMessage } from '@/blocks/hr/tenant-domains/messages';
import { useDomainLoginBinding } from '@/blocks/hr/tenant-domains/use-domain-login-binding';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';

const signInSchema = z.object({
  email: z.string().email(m['common.sign.email_placeholder']()),
  password: z.string().min(1, tDynamic('hr.attendance.required')),
});

function SignInPage() {
  const router = useRouter();
  const locale = useCurrentLocale();
  const { data: session, isPending: sessionPending } = useSession();
  // Set right before we navigate so the already-signed-in effect doesn't also fire.
  const navigatingRef = useRef(false);
  const [error, setError] = useState('');
  const [employeeBusy, setEmployeeBusy] = useState(false);
  const [otherAuthBusy, setOtherAuthBusy] = useState(false);
  const otherAuthActive = useRef(false);
  const domain = useDomainLoginBinding();
  const bindingReady =
    !domain.pending && !domain.error && (domain.canSearch || domain.bound);
  const boundEntry = bindingReady && domain.bound;
  const [employeePasswordRequired, setEmployeePasswordRequired] =
    useState(false);
  const handleEmployeeBusy = useCallback((busy: boolean) => {
    navigatingRef.current = busy;
    setEmployeeBusy(busy);
  }, []);

  // callbackUrl: internal page path, goes there directly after login.
  // redirect: either an internal path (same thing) or an app protocol URL like
  // `myapp://auth/callback`, which detours through /auth-callback for a token.
  const [redirectParam, setRedirectParam] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setRedirectParam(params.get('redirect'));
    setCallbackUrl(params.get('callbackUrl'));
  }, []);

  // Already signed in (visited /sign-in directly, or a stale callbackUrl looped
  // back here) → go to the HR home once. A full-page replace to the final
  // destination: client-pushing '/' (which itself redirects to /hr) made the
  // router bounce between /zh and /zh/hr indefinitely.
  useEffect(() => {
    if (sessionPending || navigatingRef.current) return;
    if (
      new URLSearchParams(window.location.search).get('employeePassword') ===
      '1'
    )
      return;
    if (session?.user) {
      navigatingRef.current = true;
      window.location.replace(localizeHref('/hr'));
    }
  }, [sessionPending, session?.user]);

  // Allow only same-site relative paths, and never an auth page (would loop).
  const safeCallbackUrl = safeInternalPath(callbackUrl);

  const afterLoginUrl = resolveAfterAuthUrl({
    redirect: redirectParam,
    callbackUrl,
    fallback: '/hr',
  });
  const handleEmployeeSignedIn = (companyId: string) => {
    navigatingRef.current = true;
    const destination = resolveAfterAuthUrl({
      redirect: redirectParam,
      callbackUrl,
      fallback: '/hr?companyId=' + encodeURIComponent(companyId),
    });
    window.location.assign(localizeHref(destination));
  };

  const configQuery = usePublicConfig();
  const configs = configQuery.data ?? {};

  const configsLoaded = configQuery.isSuccess;
  const emailEnabled = configs.email_auth_enabled !== 'false';
  const googleEnabled = configs.google_auth_enabled === 'true';
  const githubEnabled = configs.github_auth_enabled === 'true';
  const passwordResetEnabled = configs.password_reset_enabled === 'true';
  const hasSocial = googleEnabled || githubEnabled;
  const hasAnyMethod = emailEnabled || hasSocial;
  const centralSignIn = centralAuthEntryUrl(
    envConfigs.app_url,
    '/sign-in',
    locale
  );
  const centralRecovery = centralAuthEntryUrl(
    envConfigs.app_url,
    '/forgot-password',
    locale
  );

  const form = useForm({
    defaultValues: { email: '', password: '' },
    validators: { onSubmit: signInSchema },
    onSubmit: async ({ value }) => {
      if (
        employeeBusy ||
        employeePasswordRequired ||
        otherAuthBusy ||
        otherAuthActive.current ||
        !bindingReady
      )
        return;
      otherAuthActive.current = true;
      setError('');
      setOtherAuthBusy(true);
      try {
        const result: any = await signIn.email({
          email: value.email,
          password: value.password,
        });
        if (result.error) {
          const status = result.error.status;
          const code = result.error.code;
          const msg = result.error.message || '';
          if (
            code === 'EMAIL_NOT_VERIFIED' ||
            (status === 403 && /not verified/i.test(msg))
          ) {
            const latest = await domain.retry();
            if (latest.isError || !latest.data) {
              setError(m['common.request_failed']());
              return;
            }
            if (latest.data.bound) {
              setError(m['common.sign.verify_email_not_verified_yet']());
              return;
            }
            const verifyPath = `/verify-email?sent=1&email=${encodeURIComponent(
              value.email
            )}&callbackUrl=${encodeURIComponent(afterLoginUrl)}`;
            void authClient.sendVerificationEmail({
              email: value.email,
              callbackURL: localizeHref(afterLoginUrl),
            });
            router.push(verifyPath);
            return;
          }
          setError(msg || m['common.request_failed']());
        } else {
          // Hard navigation so the destination reloads with a fresh session
          // cookie — a client push would let the guard read a stale (logged-out)
          // session store and bounce straight back to /sign-in.
          navigatingRef.current = true;
          window.location.assign(localizeHref(afterLoginUrl));
        }
      } catch (err: any) {
        setError(err.message || m['common.request_failed']());
      } finally {
        otherAuthActive.current = false;
        setOtherAuthBusy(false);
      }
    },
  });

  async function handleSocial(provider: 'google' | 'github') {
    if (
      employeeBusy ||
      employeePasswordRequired ||
      otherAuthBusy ||
      otherAuthActive.current ||
      !bindingReady
    )
      return;
    otherAuthActive.current = true;
    setError('');
    setOtherAuthBusy(true);
    try {
      const result = await signIn.social({
        provider,
        callbackURL: afterLoginUrl,
      });
      if (result.error)
        setError(result.error.message || m['common.request_failed']());
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : m['common.request_failed']()
      );
    } finally {
      otherAuthActive.current = false;
      setOtherAuthBusy(false);
    }
  }

  return (
    <div className="bg-muted flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link href="/" className="self-center font-serif text-lg italic">
          {configs.app_name || envConfigs.app_name}
        </Link>
        <EmployeeSignIn
          disabled={otherAuthBusy}
          onBusy={handleEmployeeBusy}
          onPasswordStep={setEmployeePasswordRequired}
          onSignedIn={handleEmployeeSignedIn}
        />
        <details hidden={employeePasswordRequired} className="min-w-0">
          <summary className="text-muted-foreground cursor-pointer text-center text-sm leading-6">
            {tDynamic('hr.employeeLogin.otherAccount')}
          </summary>
          <Card className="mt-3">
            <CardHeader className="text-center">
              <CardTitle className="text-xl">
                {m['common.sign.sign_in_title']()}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {configsLoaded && !hasAnyMethod ? (
                <div className="rounded-lg border border-dashed p-6 text-center">
                  <p className="text-sm font-medium">
                    {m['common.sign.no_methods_title']()}
                  </p>
                  <p className="text-muted-foreground mt-1 text-sm">
                    {m['common.sign.no_methods_description']()}
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    form.handleSubmit();
                  }}
                >
                  <fieldset
                    disabled={employeeBusy || otherAuthBusy || !bindingReady}
                  >
                    <FieldGroup>
                      {error && (
                        <div className="bg-destructive/10 text-destructive rounded-lg p-3 text-sm">
                          {error}
                        </div>
                      )}

                      {hasSocial && (
                        <Field>
                          {googleEnabled && (
                            <Button
                              variant="outline"
                              type="button"
                              onClick={() => handleSocial('google')}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                viewBox="0 0 24 24"
                                className="size-4"
                              >
                                <path
                                  d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"
                                  fill="currentColor"
                                />
                              </svg>
                              {m['common.sign.google_sign_in']()}
                            </Button>
                          )}
                          {githubEnabled && (
                            <Button
                              variant="outline"
                              type="button"
                              onClick={() => handleSocial('github')}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                viewBox="0 0 24 24"
                                className="size-4"
                              >
                                <path
                                  d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
                                  fill="currentColor"
                                />
                              </svg>
                              {m['common.sign.github_sign_in']()}
                            </Button>
                          )}
                        </Field>
                      )}

                      {hasSocial && emailEnabled && (
                        <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">
                          {m['common.sign.or']()}
                        </FieldSeparator>
                      )}

                      {emailEnabled && (
                        <>
                          <form.Field name="email">
                            {(field) => (
                              <TextField
                                field={field}
                                label={m['common.sign.email_title']()}
                                type="email"
                                required
                                placeholder={m[
                                  'common.sign.email_placeholder'
                                ]()}
                              />
                            )}
                          </form.Field>
                          <form.Field name="password">
                            {(field) => {
                              const err = field.state.meta.isTouched
                                ? (field.state.meta.errors?.[0] as any)
                                : null;
                              const errMsg =
                                err == null
                                  ? null
                                  : typeof err === 'string'
                                    ? err
                                    : err.message
                                      ? String(err.message)
                                      : String(err);
                              return (
                                <Field>
                                  <div className="flex items-center justify-between">
                                    <FieldLabel htmlFor={field.name}>
                                      {m['common.sign.password_title']()}
                                    </FieldLabel>
                                    {passwordResetEnabled &&
                                      domain.canSearch && (
                                        <Link
                                          href="/forgot-password"
                                          className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4"
                                        >
                                          {m['common.sign.forgot_password']()}
                                        </Link>
                                      )}
                                  </div>
                                  <Input
                                    id={field.name}
                                    name={field.name}
                                    type="password"
                                    value={field.state.value}
                                    onChange={(e) =>
                                      field.handleChange(e.target.value)
                                    }
                                    onBlur={field.handleBlur}
                                    required
                                    placeholder={m[
                                      'common.sign.password_placeholder'
                                    ]()}
                                    aria-invalid={errMsg ? true : undefined}
                                  />
                                  {errMsg && (
                                    <p className="text-destructive text-sm">
                                      {errMsg}
                                    </p>
                                  )}
                                </Field>
                              );
                            }}
                          </form.Field>
                          <Field>
                            <form.Subscribe selector={(s) => s.isSubmitting}>
                              {(isSubmitting) => (
                                <Button type="submit" disabled={isSubmitting}>
                                  {isSubmitting
                                    ? '...'
                                    : m['common.sign.sign_in_title']()}
                                </Button>
                              )}
                            </form.Subscribe>
                            {domain.canSearch && (
                              <FieldDescription className="text-center">
                                {m['common.sign.accounts_by_admin']()}
                              </FieldDescription>
                            )}
                          </Field>
                        </>
                      )}
                    </FieldGroup>
                  </fieldset>
                </form>
              )}
              {boundEntry && (
                <div className="mt-4 space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
                  <p className="text-muted-foreground leading-6">
                    {domainMessage('openCentral')}
                  </p>
                  {centralSignIn ? (
                    <nav className="flex flex-wrap gap-x-4 gap-y-3">
                      <a
                        href={centralSignIn}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-4"
                      >
                        {m['common.sign.sign_in_title']()}
                      </a>
                      {passwordResetEnabled && centralRecovery && (
                        <a
                          href={centralRecovery}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline underline-offset-4"
                        >
                          {m['common.sign.forgot_password']()}
                        </a>
                      )}
                    </nav>
                  ) : (
                    <p role="alert">{m['common.request_failed']()}</p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </details>
      </div>
    </div>
  );
}

export const Route = createFileRoute('/(auth)/sign-in')({
  component: SignInPage,
});
