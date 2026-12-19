import { useId } from 'react';
import { MapPin } from 'lucide-react';

import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { at, Codes, ErrorNotice, Notice } from './common';
import {
  canSelectNearbySite,
  nearbyLocationExpired,
  type useNearbySites,
} from './use-nearby-sites';

export function NearbySites({
  nearby,
  value,
  onChange,
  disabled,
}: {
  nearby: ReturnType<typeof useNearbySites>;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const groupId = useId();
  const { query, page, setPage, evidence, ready } = nearby;
  const data = ready ? query.data : undefined;
  const number = (value: number) =>
    displayNumber(value, intlLocale(getLocale()), {
      maximumFractionDigits: 1,
    });
  const reasons = data?.reasonCodes ?? [];
  const otherReasons = reasons.filter(
    (code) => !['no_authorized_sites', 'no_compliant_sites'].includes(code)
  );
  const expired =
    data?.items.some(
      (site) => site.eligible && nearbyLocationExpired(site, evidence)
    ) ?? false;
  return (
    <section className="min-w-0 space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="flex items-center gap-2 font-semibold">
            <MapPin className="size-4 shrink-0" aria-hidden="true" />
            {at('sites.nearby')}
          </h3>
          <p className="text-muted-foreground text-sm">{at('chooseSite')}</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || query.isFetching}
          onClick={() => void query.refetch()}
        >
          {at('refresh')}
        </Button>
      </div>
      {(query.isPending || query.isFetching) && (
        <p role="status" className="text-sm">
          {at('loading')}
        </p>
      )}
      <ErrorNotice error={query.error} />
      {data && (
        <>
          <p className="text-muted-foreground text-sm">
            {at('sites.' + data.mode)}
          </p>
          {reasons.includes('no_authorized_sites') && (
            <Notice>{at('sites.no_authorized_sites')}</Notice>
          )}
          {reasons.includes('no_compliant_sites') && (
            <Notice>{at('sites.no_compliant_sites')}</Notice>
          )}
          {otherReasons.length > 0 && <Codes codes={otherReasons} />}
          {expired && <Notice>{at('reason.location_stale')}</Notice>}
          <fieldset className="min-w-0 space-y-3" disabled={disabled || !ready}>
            <legend className="sr-only">{at('chooseSite')}</legend>
            {data.items.map((site) => {
              const allowed = canSelectNearbySite(site, evidence);
              const stale = nearbyLocationExpired(site, evidence);
              const recommended = allowed && data.recommendedSiteId === site.id;
              return (
                <div
                  key={site.id}
                  className={
                    'flex min-w-0 items-start gap-3 rounded-lg border p-3 ' +
                    (allowed && value === site.id
                      ? 'border-primary bg-primary/5'
                      : 'bg-background')
                  }
                >
                  <input
                    type="radio"
                    id={groupId + '-' + site.id}
                    name={groupId}
                    value={site.id}
                    checked={allowed && value === site.id}
                    disabled={!allowed}
                    onChange={() => onChange(site.id)}
                    className="accent-primary mt-1 size-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <label
                      htmlFor={groupId + '-' + site.id}
                      className="block font-medium break-words"
                    >
                      {site.name}
                    </label>
                    {recommended && (
                      <span className="text-primary block text-xs font-medium">
                        {at('sites.recommended')}
                      </span>
                    )}
                    <span className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      <span>
                        {at('distance')}:{' '}
                        {site.location.distanceMeters == null
                          ? at('sites.distance_unknown')
                          : number(site.location.distanceMeters) +
                            ' ' +
                            at('meters')}
                      </span>
                      <span>
                        {at('geometry')}:{' '}
                        {at('geometry.' + site.location.geometry)}
                      </span>
                      <span>
                        {at('accuracy')}:{' '}
                        {site.location.accuracyMeters == null
                          ? at('unknown')
                          : number(site.location.accuracyMeters) +
                            ' ' +
                            at('meters')}
                      </span>
                    </span>
                    {(site.location.flags.length > 0 || stale) && (
                      <div>
                        <Codes
                          codes={[
                            ...site.location.flags,
                            ...(stale ? ['location_stale'] : []),
                          ]}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </fieldset>
          {data.total > data.pageSize && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {at('previous')}
              </Button>
              <span>
                {number(page)} /{' '}
                {number(Math.max(1, Math.ceil(data.total / data.pageSize)))}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || page * data.pageSize >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {at('next')}
              </Button>
            </div>
          )}
          {page > Math.max(1, Math.ceil(data.total / data.pageSize)) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() =>
                setPage(Math.max(1, Math.ceil(data.total / data.pageSize)))
              }
            >
              {at('lastPage')}
            </Button>
          )}
        </>
      )}
      <p className="text-muted-foreground text-sm leading-relaxed">
        {at('sites.payroll_review')}
      </p>
      <p className="text-muted-foreground text-sm leading-relaxed">
        {at('locationEvidenceHelp')}
      </p>
    </section>
  );
}
