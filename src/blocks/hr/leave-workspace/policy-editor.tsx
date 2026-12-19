import { useState } from 'react';

import type { LeaveManagementConfiguration } from '@/config/hr/leave-management';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { useOptionalEntitlementWrite } from '../leave-entitlements/use-entitlements';
import { t } from '../workspace/helpers';
import { AddButton, Empty, ErrorNotice, lt, Minutes } from './common';
import { PolicyDraft } from './policy-draft';
import {
  useManagementWrite,
  type ManagementDraft,
} from './use-leave-management';

export function PolicyEditor({
  companyId,
  configuration,
}: {
  companyId: string;
  configuration: LeaveManagementConfiguration;
}) {
  const legacyWrite = useManagementWrite(companyId);
  const dedicated = useOptionalEntitlementWrite();
  const write = dedicated
    ? {
        isPending: dedicated.busy || dedicated.unresolved,
        error: null,
        mutateAsync: (c: ManagementDraft) =>
          dedicated.run(c.action as 'policy.save' | 'policy.publish', c.data),
        mutate: (c: ManagementDraft) => {
          void dedicated
            .run(c.action as 'policy.save' | 'policy.publish', c.data)
            .catch(() => {});
        },
      }
    : legacyWrite;
  const [selection, setSelection] = useState<string | null>(null);
  const selected = configuration.policies.find(
    (record) => record.id === selection
  );
  const currentWorkflow = configuration.workflows.find(
    (record) => record.isCurrent && record.status === 'published'
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{lt('policies')}</h2>
        <AddButton
          onClick={() => setSelection('new')}
          disabled={write.isPending}
        >
          {lt('newPolicy')}
        </AddButton>
      </div>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('companyWorkflow')}:{' '}
        {currentWorkflow
          ? configuredText(
              currentWorkflow.definition.name,
              currentWorkflow.definition.nameTranslations,
              getLocale()
            ) +
            ' · v' +
            currentWorkflow.revision
          : lt('chooseWorkflow')}
      </p>
      <ErrorNotice error={write.error} />
      {!configuration.policies.length ? (
        <Empty>{lt('noPolicies')}</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {configuration.policies.map((record) => (
            <article
              className="bg-card space-y-3 rounded-xl border p-4"
              key={record.id}
            >
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {configuredText(
                    record.definition.name,
                    record.definition.nameTranslations,
                    getLocale()
                  )}
                </strong>
                <span className="text-muted-foreground text-sm">
                  v{record.revision} · {lt(record.status)}
                  {record.isCurrent ? ' · ' + lt('current') : ''}
                </span>
              </div>
              <p className="text-muted-foreground text-xs">
                {record.definition.code} ·{' '}
                {t('leave.type.' + record.definition.leaveType)}
              </p>
              {record.definition.calculation?.mode === 'roster' && (
                <p className="text-sm text-amber-700" role="status">
                  {lt('rosterMode')} ·{' '}
                  {lt(
                    configuration.rosterPolicyPublishTestOnly
                      ? 'rosterSetting.testOnly'
                      : 'rosterModeHelp'
                  )}
                </p>
              )}
              {record.definition.entitlementMode === 'annual' &&
                !record.definition.funding &&
                record.definition.annualGrantStrategy !==
                  'full_year_coverage' && (
                  <p className="text-sm text-amber-700" role="status">
                    {lt('annualLegacyHint')}
                  </p>
                )}
              <dl className="grid gap-2 text-sm">
                <div>
                  <dt className="inline">{lt('dailyMinutes')}: </dt>
                  <dd className="inline">
                    <Minutes value={record.definition.dailyMinutes} />
                  </dd>
                </div>
                {record.definition.calculation?.mode !== 'roster' && (
                  <div>
                    <dt className="inline">{lt('workWeek')}: </dt>
                    <dd className="inline">
                      {record.definition.workWeek
                        .map((day) => lt('weekday.' + (day % 7)))
                        .join(' · ')}
                    </dd>
                  </div>
                )}
                {record.definition.calculation?.mode === 'roster' && (
                  <>
                    <div>
                      <dt className="inline">{lt('rosterHoliday')}: </dt>
                      <dd className="inline">
                        {lt(
                          record.definition.calculation.publicHolidays ===
                            'include'
                            ? 'rosterHolidayInclude'
                            : 'rosterHolidayExclude'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">{lt('rosterYear')}: </dt>
                      <dd className="inline">
                        {lt(
                          record.definition.calculation.yearAttribution ===
                            'natural_date'
                            ? 'rosterYearNatural'
                            : record.definition.calculation.yearAttribution ===
                                'business_date'
                              ? 'rosterYearBusiness'
                              : 'rosterYearUnselected'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">{lt('rosterHalfDay')}: </dt>
                      <dd className="inline">
                        {lt(
                          record.definition.calculation.halfDay ===
                            'paid_minutes'
                            ? 'rosterHalfPaidMinutes'
                            : 'rosterHalfDisabled'
                        )}
                      </dd>
                    </div>
                  </>
                )}
                <div>
                  <dt className="inline">{lt('grantMode')}: </dt>
                  <dd className="inline">
                    {record.definition.quotaMode === 'unlimited'
                      ? lt('unlimitedQuota')
                      : lt('grant.' + record.definition.entitlementMode)}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={write.isPending}
                  onClick={() => setSelection(record.id)}
                >
                  {lt(record.status === 'draft' ? 'edit' : 'copyDraft')}
                </Button>
                {record.status === 'draft' && (
                  <Button
                    disabled={
                      write.isPending ||
                      !currentWorkflow ||
                      (record.definition.calculation?.mode === 'roster' &&
                        !configuration.rosterPolicyPublishTestOnly) ||
                      selection === record.id
                    }
                    onClick={() =>
                      write.mutate({
                        action: 'policy.publish',
                        data: { id: record.id, version: record.version },
                      })
                    }
                  >
                    {lt('publish')}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {selection && (
        <PolicyDraft
          key={(selected?.id || 'new') + ':' + (selected?.version || 0)}
          record={selected}
          configuration={configuration}
          busy={write.isPending}
          save={write.mutateAsync}
          close={() => setSelection(null)}
        />
      )}
    </div>
  );
}
