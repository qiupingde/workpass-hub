import { Copy, Globe2 } from 'lucide-react';
import { toast } from 'sonner';

import type { TenantDomain } from '@/config/hr/tenant-domains';
import { Button } from '@/components/ui/button';

import { domainTimestamp, domainMessage as t } from './messages';
import type { DomainCommand } from './use-tenant-domains';

export type ExistingDomainAction = Exclude<DomainCommand['action'], 'add'>;

export function DomainCard({
  domain,
  busy,
  onAction,
}: {
  domain: TenantDomain;
  busy: boolean;
  onAction: (domain: TenantDomain, action: ExistingDomainAction) => void;
}) {
  const challengeExpired = domain.verificationRecord.expiresAt <= Date.now();
  const ownershipExpired =
    !domain.verificationExpiresAt || domain.verificationExpiresAt <= Date.now();
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  };
  return (
    <article
      className="bg-card space-y-5 rounded-xl border p-5"
      aria-labelledby={'domain-' + domain.id}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h2
            id={'domain-' + domain.id}
            className="flex items-center gap-2 text-lg font-semibold"
          >
            <Globe2 className="size-5 shrink-0" aria-hidden="true" />
            <span className="break-all">{domain.hostname}</span>
          </h2>
          <p className="text-muted-foreground text-xs">
            {t('updated')}: {domainTimestamp(domain.updatedAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="bg-muted rounded-full px-3 py-1 text-xs font-medium">
            {t('status.' + domain.status)}
          </span>
          {domain.verifiedAt && ownershipExpired ? (
            <span className="text-destructive rounded-full border px-3 py-1 text-xs">
              {t('ownershipExpired')}
            </span>
          ) : null}
        </div>
      </div>
      <div className="bg-muted/30 space-y-3 rounded-lg border p-4">
        <p className="text-sm font-medium">{t('dnsRecord')}</p>
        <p className="text-muted-foreground text-sm leading-6">
          {t('dnsHelp')}
        </p>
        <dl className="grid gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs">{t('recordType')}</dt>
            <dd className="mt-1 font-mono">{domain.verificationRecord.type}</dd>
          </div>
          {(
            [
              ['recordName', domain.verificationRecord.name],
              ['recordValue', domain.verificationRecord.value],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{t(label)}</dt>
              <dd className="mt-1 flex items-start gap-2">
                <code className="bg-background min-w-0 flex-1 rounded border p-2 text-xs leading-6 break-all select-all">
                  {value}
                </code>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label={t(
                    label === 'recordName' ? 'copyName' : 'copyValue'
                  )}
                  onClick={() => void copy(value)}
                >
                  <Copy className="size-4" />
                </Button>
              </dd>
            </div>
          ))}
          <div>
            <dt className="text-muted-foreground text-xs">
              {t('challengeExpires')}
            </dt>
            <dd className="mt-1">
              {domainTimestamp(domain.verificationRecord.expiresAt)}
              {challengeExpired ? (
                <span className="text-destructive ml-2">{t('expired')}</span>
              ) : null}
            </dd>
          </div>
        </dl>
        {challengeExpired ? (
          <p className="text-muted-foreground text-sm">{t('renewHelp')}</p>
        ) : null}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground text-xs">{t('lastCheck')}</dt>
          <dd className="mt-1">{domainTimestamp(domain.lastCheckedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">{t('verifiedAt')}</dt>
          <dd className="mt-1">{domainTimestamp(domain.verifiedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">
            {t('ownershipExpires')}
          </dt>
          <dd className="mt-1">
            {domainTimestamp(domain.verificationExpiresAt)}
          </dd>
        </div>
      </dl>
      {domain.lastVerificationError ? (
        <p role="status" className="text-destructive text-sm">
          {t('verification.' + domain.lastVerificationError)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={busy || challengeExpired}
          onClick={() => onAction(domain, 'verify')}
        >
          {t('verify')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onAction(domain, 'rotate')}
        >
          {t('rotate')}
        </Button>
        {domain.status === 'enabled' ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onAction(domain, 'disable')}
          >
            {t('disable')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={busy || ownershipExpired}
            onClick={() => onAction(domain, 'enable')}
          >
            {t('enable')}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="text-destructive"
          disabled={busy}
          onClick={() => onAction(domain, 'remove')}
        >
          {t('remove')}
        </Button>
      </div>
    </article>
  );
}
