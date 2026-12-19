import { useQuery } from '@tanstack/react-query';

import { useSession } from '@/core/auth/client';
import type { HolidayObservanceConfiguration } from '@/config/hr/holiday-observances';
import { readHolidays } from '@/lib/hr-holiday-observances-client';

import { Field, ht, Issues, Notice, QueryBody, selectClass } from './common';

export function CalendarComponentField({
  companyId,
  value,
  onChange,
  disabled,
}: {
  companyId: string;
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  disabled: boolean;
}) {
  const session = useSession(),
    userId = session.data?.user.id;
  const q = useQuery({
    queryKey: ['holiday-observances', userId, companyId, 'configuration'],
    queryFn: ({ signal }) =>
      readHolidays<HolidayObservanceConfiguration>(
        companyId,
        'configuration',
        {},
        signal
      ),
    enabled: !!userId,
    retry: false,
    gcTime: 0,
  });
  return (
    <section className="space-y-3">
      <QueryBody query={q}>
        {(c) => {
          const selected = value === undefined ? c.componentRule.key : value,
            option = c.componentOptions.find((x) => x.key === selected);
          return (
            <>
              <Field label={ht('component')} hint={ht('componentHelp')}>
                <select
                  className={selectClass}
                  value={selected ?? ''}
                  disabled={disabled || !c.canManage}
                  onChange={(e) => onChange(e.target.value || null)}
                >
                  <option value="">{ht('componentUnconfigured')}</option>
                  {selected && !option && (
                    <option value={selected}>
                      {selected} · {ht('currentUnavailable')}
                    </option>
                  )}
                  {c.componentOptions.map((o) => (
                    <option
                      key={o.key}
                      value={o.key}
                      disabled={!o.canSelect && o.key !== selected}
                    >
                      {o.key} · {o.policyNames.join(' / ')}
                      {!o.canSelect ? ' · ' + ht('currentUnavailable') : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {option && <Issues codes={option.unavailableCodes} />}
              <Notice>{ht('calendarComponentPreserved')}</Notice>
            </>
          );
        }}
      </QueryBody>
    </section>
  );
}
