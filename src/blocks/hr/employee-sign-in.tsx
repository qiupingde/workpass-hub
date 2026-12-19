import { useEffect, useState } from 'react';

import { tDynamic } from '@/core/i18n/dynamic';
import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import {
  readCompanyMemory,
  rememberLoginCompany,
  type CompanyMemory,
  type LoginCompany,
} from './employee-sign-in/company-memory';
import { CompanyPicker } from './employee-sign-in/company-picker';
import { EmployeeCredentials } from './employee-sign-in/credentials';
import {
  employeePasswordStepPath,
  InitialEmployeePassword,
  passwordCompanyForBinding,
  readEmployeePasswordStep,
} from './employee-sign-in/initial-password';
import { ErrorNotice } from './leave-workspace/common';
import { domainMessage } from './tenant-domains/messages';
import { useDomainLoginBinding } from './tenant-domains/use-domain-login-binding';

const text = (key: string) => tDynamic('hr.employeeLogin.' + key);

export function EmployeeSignIn({
  disabled = false,
  onBusy,
  onPasswordStep,
  onSignedIn,
}: {
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onPasswordStep: (required: boolean) => void;
  onSignedIn: (companyId: string) => void;
}) {
  const domain = useDomainLoginBinding();
  const [memory, setMemory] = useState<CompanyMemory>({
    companies: [],
    selectedId: '',
  });
  const [chosenCompany, setChosenCompany] = useState<LoginCompany | null>(null);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [passwordStep, setPasswordStep] = useState(false);
  const [passwordCompanyId, setPasswordCompanyId] = useState<string | null>(
    null
  );
  const [bindingResolved, setBindingResolved] = useState(false);
  useEffect(() => {
    if (!domain.pending && !domain.error && (domain.canSearch || domain.bound))
      setBindingResolved(true);
  }, [domain.pending, domain.error, domain.canSearch, domain.bound]);
  useEffect(() => {
    const stored = readCompanyMemory();
    setMemory(stored);
    setChosenCompany(
      stored.companies.find((company) => company.id === stored.selectedId) ??
        null
    );
    const step = readEmployeePasswordStep(window.location.search);
    // Keep even malformed step markers in the blocked password screen. This
    // also prevents the enclosing signed-in redirect from hiding the escape.
    if (step.required)
      window.history.replaceState(
        window.history.state,
        '',
        employeePasswordStepPath(window.location.href, step)
      );
    setPasswordStep(step.required);
    setPasswordCompanyId(step.companyId);
    onPasswordStep(step.required);
  }, [onPasswordStep]);
  const company: LoginCompany | null = domain.bound
    ? domain.company
    : chosenCompany;
  const ready = !disabled && domain.canSubmit && !!company;
  const domainError =
    domain.error?.name === 'ZodError'
      ? new Error(m['common.request_failed']())
      : domain.error;
  const authenticate = async (credentials: {
    employeeNumber: string;
    password: string;
  }) => {
    if (!ready || !company) throw new Error(text('companyRequired'));
    const selected = company;
    setBusy(true);
    onBusy(true);
    try {
      // Recheck the current host binding before sending credentials. No URL is
      // accepted from a company result or persisted company preference.
      const latest = await domain.retry();
      if (latest.isError || !latest.data)
        throw latest.error?.name === 'ZodError'
          ? new Error(m['common.request_failed']())
          : latest.error || new Error(domainMessage('loginUnavailable'));
      if (latest.data.bound && latest.data.company?.id !== selected.id)
        throw new Error(domainMessage('loginUnavailable'));
      const result = await apiPost<{
        companyId: string;
        requiresPasswordChange: boolean;
      }>('/api/hr/mobile/sign-in', { companyId: selected.id, ...credentials });
      if (!latest.data.bound) {
        rememberLoginCompany(selected, remember);
        setMemory(readCompanyMemory());
      }
      if (result.requiresPasswordChange) {
        const step = { required: true, companyId: result.companyId };
        window.history.replaceState(
          window.history.state,
          '',
          employeePasswordStepPath(window.location.href, step)
        );
        setPasswordCompanyId(result.companyId);
        setPasswordStep(true);
        onPasswordStep(true);
      } else {
        onSignedIn(result.companyId);
      }
    } catch (error) {
      onBusy(false);
      throw error;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="min-w-0 [overflow-wrap:anywhere]">
      <CardHeader>
        <CardTitle className="text-xl leading-8">
          {passwordStep
            ? text('initialPasswordTitle')
            : tDynamic('hr.employee_access.employee_number_sign_in')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {passwordStep ? (
          <>
            {domain.pending && (
              <p role="status" className="text-sm">
                {domainMessage('loginChecking')}
              </p>
            )}
            {domainError ? (
              <div className="space-y-3">
                <ErrorNotice error={domainError} />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void domain.retry()}
                >
                  {domainMessage('loginRetry')}
                </Button>
              </div>
            ) : domain.bound && !domain.company ? (
              <p role="alert" className="text-sm leading-6">
                {domainMessage('loginUnavailable')}
              </p>
            ) : null}
            <InitialEmployeePassword
              companyId={passwordCompanyForBinding(passwordCompanyId, {
                bound: domain.bound,
                companyId: domain.company?.id ?? null,
              })}
              disabled={disabled || !domain.canSubmit}
              onBusy={onBusy}
              onComplete={(companyId) => {
                setPasswordStep(false);
                setPasswordCompanyId(null);
                onPasswordStep(false);
                onSignedIn(companyId);
              }}
            />
          </>
        ) : !bindingResolved && domain.pending && !domain.error ? (
          <p role="status" className="text-sm">
            {domainMessage('loginChecking')}
          </p>
        ) : domainError ? (
          <div className="space-y-3">
            <ErrorNotice error={domainError} />
            <Button
              type="button"
              variant="outline"
              onClick={() => void domain.retry()}
            >
              {domainMessage('loginRetry')}
            </Button>
          </div>
        ) : domain.bound && !domain.company ? (
          <p role="alert" className="text-sm leading-6">
            {domainMessage('loginUnavailable')}
          </p>
        ) : (
          <>
            {domain.pending && (
              <p role="status" className="text-sm">
                {domainMessage('loginChecking')}
              </p>
            )}
            {domain.bound ? (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground leading-6">
                  {domainMessage('loginBound')}
                </p>
                <div className="bg-muted rounded-lg p-3">
                  <p className="text-muted-foreground text-xs">
                    {domainMessage('company')}
                  </p>
                  <p className="mt-1 font-medium">{company?.name}</p>
                  <p className="text-muted-foreground">{company?.code}</p>
                </div>
              </div>
            ) : domain.canSearch || company ? (
              <CompanyPicker
                memory={memory}
                selected={company}
                disabled={disabled || busy || domain.locked}
                onSelect={setChosenCompany}
              />
            ) : null}
            {company && !domain.bound && (
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 shrink-0"
                  checked={remember}
                  disabled={disabled || busy}
                  onChange={(event) => setRemember(event.target.checked)}
                />
                <span className="min-w-0 leading-6">
                  {text('rememberCompany')}
                </span>
              </label>
            )}
            <EmployeeCredentials
              key={company?.id ?? 'no-company'}
              disabled={!ready || busy}
              onSubmit={authenticate}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
