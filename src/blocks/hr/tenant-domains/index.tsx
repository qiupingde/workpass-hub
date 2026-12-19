import { useState } from 'react';
import { ArrowLeft, Globe2, RefreshCw, ShieldCheck } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import type { TenantDomain } from '@/config/hr/tenant-domains';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { centralDomainSettingsUrl } from './central-entry';
import { DomainCard, type ExistingDomainAction } from './domain-card';
import { DomainForm } from './domain-form';
import { domainTimestamp, domainMessage as t } from './messages';
import { useTenantDomains } from './use-tenant-domains';

function DomainContent({
  model,
}: {
  model: ReturnType<typeof useTenantDomains>;
}) {
  const [pending, setPending] = useState<{
    domain: TenantDomain;
    action: ExistingDomainAction;
  } | null>(null);
  const centralUrl = centralDomainSettingsUrl(model.companyId, getLocale());
  const affectsCurrentAddress =
    !!pending &&
    ['disable', 'rotate', 'remove'].includes(pending.action) &&
    typeof window !== 'undefined' &&
    window.location.hostname.toLowerCase().replace(/\.$/, '') ===
      pending.domain.hostname;
  const run = async (domain: TenantDomain, action: ExistingDomainAction) => {
    try {
      await model.write.mutateAsync({
        action,
        id: domain.id,
        version: domain.version,
      });
      setPending(null);
    } catch {
      // The mutation error is rendered below and the list is refreshed.
      // Close the stale confirmation so retries use the refreshed row version.
      setPending(null);
    }
  };
  return (
    <>
      <DomainForm
        busy={model.busy}
        onAdd={(hostname) =>
          model.write.mutateAsync({ action: 'add', hostname })
        }
      />
      {model.write.error ? (
        <p
          role="alert"
          className="text-destructive rounded-lg border p-4 text-sm"
        >
          {model.write.error.message}
        </p>
      ) : null}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {model.query.data!.items.map((domain) => (
          <DomainCard
            key={domain.id}
            domain={domain}
            busy={model.busy}
            onAction={(item, action) => {
              model.write.reset();
              if (action === 'verify') void run(item, action);
              else setPending({ domain: item, action });
            }}
          />
        ))}
      </div>
      {!model.query.data!.items.length ? (
        <p className="text-muted-foreground rounded-xl border border-dashed p-8 text-center">
          {t('empty')}
        </p>
      ) : null}
      <details className="bg-card rounded-xl border p-5">
        <summary className="cursor-pointer font-semibold">
          {t('auditTitle')}
        </summary>
        <p className="text-muted-foreground mt-2 text-sm">{t('auditHelp')}</p>
        {model.query.data!.audit.length ? (
          <ol className="mt-4 divide-y">
            {model.query.data!.audit.map((entry) => (
              <li key={entry.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>
                    {t(
                      'audit.' + entry.action.replace(/^company\.domain\./, '')
                    )}
                  </strong>
                  <time
                    className="text-muted-foreground text-xs"
                    dateTime={new Date(entry.recordedAt).toISOString()}
                  >
                    {domainTimestamp(entry.recordedAt)}
                  </time>
                </div>
                <p className="break-all">{entry.hostname}</p>
                <p className="text-muted-foreground text-xs break-all">
                  {t('actor')}: {entry.actorUserId}
                </p>
                {entry.reason ? (
                  <p className="text-muted-foreground text-xs">
                    {t('verification.' + entry.reason)}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground mt-4 text-sm">
            {t('auditEmpty')}
          </p>
        )}
      </details>
      <Dialog
        open={!!pending}
        onOpenChange={(open) => {
          if (!open && !model.busy) setPending(null);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {pending ? t(pending.action + 'Title') : ''}
            </DialogTitle>
            <DialogDescription>
              {pending ? t(pending.action + 'Help') : ''}
            </DialogDescription>
          </DialogHeader>
          <p className="font-medium break-all">{pending?.domain.hostname}</p>
          {affectsCurrentAddress ? (
            <div className="bg-muted rounded-lg border p-3 text-sm leading-6">
              <p>{t('currentAddressWarning')}</p>
              {centralUrl ? (
                <a
                  href={centralUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary mt-2 inline-block underline underline-offset-4"
                >
                  {t('openCentral')}
                </a>
              ) : null}
            </div>
          ) : null}
          {model.write.error ? (
            <p role="alert" className="text-destructive text-sm">
              {model.write.error.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={model.busy}
              onClick={() => setPending(null)}
            >
              {t('cancel')}
            </Button>
            <Button
              variant={pending?.action === 'remove' ? 'destructive' : 'default'}
              disabled={model.busy || !pending}
              onClick={() => {
                if (pending) void run(pending.domain, pending.action);
              }}
            >
              {model.busy ? t('saving') : t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function TenantDomainsWorkspace() {
  const model = useTenantDomains();
  const error = model.boot.error || model.query.error;
  const centralUrl = centralDomainSettingsUrl(model.companyId, getLocale());
  return (
    <main className="bg-background text-foreground min-h-screen p-4 md:p-9">
      <div className="mx-auto max-w-6xl space-y-6">
        <Link href="/hr" className={buttonVariants({ variant: 'ghost' })}>
          <ArrowLeft className="size-4" />
          {t('back')}
        </Link>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-3 text-2xl font-semibold tracking-tight md:text-3xl">
              <Globe2 className="shrink-0" />
              {t('title')}
            </h1>
            <p className="text-muted-foreground mt-2 max-w-3xl text-sm leading-7">
              {t('description')}
            </p>
          </div>
          <Button
            variant="outline"
            disabled={
              model.boot.isFetching ||
              model.query.isFetching ||
              model.busy ||
              !model.session.data?.user
            }
            onClick={() => {
              void model.boot.refetch();
              if (model.companyId && model.canManage)
                void model.query.refetch();
            }}
          >
            <RefreshCw
              className={model.query.isFetching ? 'animate-spin' : ''}
            />
            {t('refresh')}
          </Button>
        </header>
        <div className="bg-muted/40 flex items-start gap-3 rounded-xl border p-4 text-sm leading-6">
          <ShieldCheck className="mt-1 size-5 shrink-0" />
          <div className="space-y-2">
            <p>{t('securityBoundary')}</p>
            <p>{t('deploymentBoundary')}</p>
            {centralUrl ? (
              <a
                href={centralUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary inline-block underline underline-offset-4"
              >
                {t('openCentral')}
              </a>
            ) : null}
          </div>
        </div>
        {model.session.isPending ? (
          <p role="status">{t('loading')}</p>
        ) : !model.session.data?.user ? (
          <Link
            href="/sign-in?callbackUrl=%2Fhr%2Fdomains"
            className={buttonVariants()}
          >
            {t('signIn')}
          </Link>
        ) : (
          <>
            <label className="flex max-w-lg flex-col gap-2 text-sm">
              <span>{t('company')}</span>
              <select
                className="bg-card min-w-0 rounded-md border p-3"
                value={model.companyId || ''}
                disabled={model.busy || model.boot.isFetching}
                onChange={(event) => {
                  model.write.reset();
                  model.changeCompany(event.target.value);
                }}
              >
                {!model.boot.data?.companies.length ? (
                  <option value="">{t('noCompany')}</option>
                ) : null}
                {model.boot.data?.companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
            {error ? (
              <div
                role="alert"
                className="text-destructive space-y-3 rounded-lg border p-4"
              >
                <p>{error.message}</p>
                <Button
                  variant="outline"
                  onClick={() => {
                    void model.boot.refetch();
                    if (model.companyId && model.canManage)
                      void model.query.refetch();
                  }}
                >
                  {t('retry')}
                </Button>
              </div>
            ) : null}
            {model.boot.isPending ? (
              <p role="status">{t('loading')}</p>
            ) : !model.companyId ? (
              <p className="text-muted-foreground">{t('noCompany')}</p>
            ) : !model.canManage ? (
              <p
                role="status"
                className="text-muted-foreground rounded-lg border p-5"
              >
                {t('permissionDenied')}
              </p>
            ) : model.query.isPending ? (
              <p role="status">{t('loading')}</p>
            ) : model.query.data && !error ? (
              <DomainContent key={model.companyId} model={model} />
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
