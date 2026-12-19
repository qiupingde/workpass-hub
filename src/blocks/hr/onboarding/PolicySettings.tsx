import { useState } from 'react';

import { apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { configurableProfileFields, fieldLabel, t } from './shared';

type Mode = 'optional' | 'required' | 'deferrable';
type Policy = { version: number; rules: Record<string, Mode> };

export function PolicySettings({ companyId }: { companyId: string }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const request = (action: string, data: object) =>
    apiPost<Policy>('/api/hr/command', { companyId, action, data });
  return (
    <div className="space-y-3">
      <Button
        variant="outline"
        type="button"
        disabled={busy}
        onClick={async () => {
          if (open) {
            setOpen(false);
            return;
          }
          setBusy(true);
          setMessage('');
          try {
            setPolicy(await request('onboarding.policy.get', {}));
            setOpen(true);
          } catch {
            setMessage(t('policyError'));
          } finally {
            setBusy(false);
          }
        }}
      >
        {t('policySettings')}
      </Button>
      {open && policy && (
        <section className="space-y-3 rounded-lg border p-4">
          <p className="text-muted-foreground text-sm">{t('policyHelp')}</p>
          <p className="text-sm">
            {t('policyVersion')} {policy.version}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {configurableProfileFields.map((key) => (
              <label key={key} className="grid gap-1 text-sm">
                {fieldLabel(key)}
                <select
                  className="bg-background rounded-md border p-2"
                  value={policy.rules[key] ?? 'optional'}
                  disabled={busy}
                  onChange={(event) =>
                    setPolicy({
                      ...policy,
                      rules: {
                        ...policy.rules,
                        [key]: event.target.value as Mode,
                      },
                    })
                  }
                >
                  {(['optional', 'required', 'deferrable'] as const).map(
                    (mode) => (
                      <option key={mode} value={mode}>
                        {t('policyMode.' + mode)}
                      </option>
                    )
                  )}
                </select>
              </label>
            ))}
          </div>
          <Button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setMessage('');
              try {
                setPolicy(await request('onboarding.policy.save', policy));
                setMessage(t('policySaved'));
              } catch {
                setMessage(t('policyError'));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('policySave')}
          </Button>
        </section>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
