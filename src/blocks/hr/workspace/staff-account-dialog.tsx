import { useState } from 'react';
import { Copy, UserPlus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { t } from './helpers';

// No public sign-up: a company admin creates staff accounts here. The server
// returns the generated initial password exactly once; it is shown in this
// dialog and never stored client-side. The new user must change it at first
// sign-in before any HR page loads.
const ROLES = ['hr', 'caseworker', 'finance', 'foreman', 'admin'] as const;

type Created = { email: string; initialPassword: string };

export function StaffAccountButton({
  run,
}: {
  run: (
    action: string,
    data: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<(typeof ROLES)[number]>('hr');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  const reset = () => {
    setName('');
    setEmail('');
    setRole('hr');
    setError('');
    setCreated(null);
    setCopied(false);
  };
  const close = () => {
    if (pending) return;
    setOpen(false);
    reset();
  };
  const submit = async () => {
    setPending(true);
    setError('');
    try {
      const result = await run('member.createAccount', {
        name: name.trim(),
        email: email.trim(),
        role,
      });
      setCreated({
        email: String(result.email ?? email.trim().toLowerCase()),
        initialPassword: String(result.initialPassword ?? ''),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <UserPlus />
        {t('staffAccount.create')}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {created
                ? t('staffAccount.createdTitle')
                : t('staffAccount.create')}
            </DialogTitle>
            <DialogDescription>
              {created
                ? t('staffAccount.createdHelp')
                : t('staffAccount.createHelp')}
            </DialogDescription>
          </DialogHeader>
          {created ? (
            <dl className="grid gap-3 text-sm" data-testid="staff-credentials">
              <div>
                <dt className="text-muted-foreground">
                  {t('staffAccount.email')}
                </dt>
                <dd className="font-mono break-all">{created.email}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t('staffAccount.initialPassword')}
                </dt>
                <dd className="flex items-center gap-2">
                  <code
                    className="bg-muted rounded px-2 py-1 font-mono break-all"
                    data-testid="staff-initial-password"
                  >
                    {created.initialPassword}
                  </code>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('staffAccount.copy')}
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(created.initialPassword)
                        .then(() => setCopied(true))
                        .catch(() => {});
                    }}
                  >
                    <Copy />
                  </Button>
                  {copied && (
                    <span className="text-muted-foreground text-xs">
                      {t('staffAccount.copied')}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <form
              id="staff-account-form"
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <label className="grid gap-2 text-sm">
                <span>{t('staffAccount.name')}</span>
                <Input
                  name="name"
                  value={name}
                  required
                  maxLength={120}
                  disabled={pending}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm">
                <span>{t('staffAccount.email')}</span>
                <Input
                  name="email"
                  type="email"
                  value={email}
                  required
                  maxLength={254}
                  disabled={pending}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm">
                <span>{t('field.role')}</span>
                <select
                  name="role"
                  className="border-input bg-background h-9 rounded-md border px-3"
                  value={role}
                  disabled={pending}
                  onChange={(e) =>
                    setRole(e.target.value as (typeof ROLES)[number])
                  }
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t('role.' + r)}
                    </option>
                  ))}
                </select>
              </label>
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
            </form>
          )}
          <DialogFooter>
            {created ? (
              <Button onClick={close}>{t('staffAccount.done')}</Button>
            ) : (
              <>
                <Button variant="outline" disabled={pending} onClick={close}>
                  {t('cancel')}
                </Button>
                <Button
                  type="submit"
                  form="staff-account-form"
                  disabled={pending || !name.trim() || !email.trim()}
                >
                  {t('staffAccount.submit')}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
