import { useEffect, useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { RosterConfiguration, RosterPlan } from '@/config/hr/roster';
import { ApiError } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';

import { today } from '../workspace/helpers';
import { Notice, QueryBody, rt } from './common';
import { PlanCreate } from './create';
import { DayPanel } from './day';
import { PlanDetail, Plans } from './plans';
import { recoveryUserPrefix } from './recovery';
import { Teams } from './teams';
import {
  RosterOperations,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

export function CompanyRoster({
  ctx,
  planId,
  onPlan,
}: {
  ctx: RosterContext;
  planId: string;
  onPlan: (id: string) => void;
}) {
  const configuration = useRosterQuery<RosterConfiguration>(
    ctx,
    'configuration'
  );
  const [tab, setTab] = useState(planId ? 'plan' : 'plans'),
    [withdraw, setWithdraw] = useState<RosterPlan | undefined>(),
    [day, setDay] = useState({ personId: '', date: today() });
  useEffect(() => {
    if (
      (configuration.error instanceof ApiError &&
        [401, 403, 404].includes(configuration.error.httpStatus ?? 0)) ||
      configuration.data?.canManage === false
    ) {
      try {
        sessionStorage.removeItem(
          recoveryUserPrefix(ctx.userId) + ctx.companyId
        );
      } catch {}
    }
  }, [
    configuration.error,
    configuration.data?.canManage,
    ctx.userId,
    ctx.companyId,
  ]);
  const openPlan = (id: string) => {
    onPlan(id);
    setTab('plan');
    setWithdraw(undefined);
  };
  return (
    <QueryBody query={configuration}>
      {(data) => (
        <RosterOperations
          key={ctx.userId + ':' + ctx.companyId + ':' + data.canManage}
          ctx={ctx}
          canManage={data.canManage}
          onRecovered={(command, value) => {
            if (command.action.startsWith('plan.')) openPlan(value.id);
          }}
        >
          <div className="space-y-5">
            <p className="text-sm">
              {rt('timezone')}: {data.timezone}
            </p>
            <nav className="flex flex-wrap gap-3 border-b pb-4">
              {(data.canManage
                ? ['plans', 'new', 'teams', 'day']
                : ['day']
              ).map((value) => (
                <Button
                  key={value}
                  variant={
                    tab === value || (!data.canManage && value === 'day')
                      ? 'default'
                      : 'outline'
                  }
                  onClick={() => {
                    setTab(value);
                    if (value !== 'plan') onPlan('');
                    setWithdraw(undefined);
                  }}
                >
                  {rt('tab.' + value)}
                </Button>
              ))}
              <Link
                className={buttonVariants({ variant: 'outline' })}
                href={
                  '/hr-scheduling?companyId=' +
                  encodeURIComponent(ctx.companyId)
                }
              >
                {rt(data.canManage ? 'manageShifts' : 'scheduleCalendar')}
              </Link>
            </nav>
            <Notice>
              {rt('priorityHelp')}:{' '}
              {data.priorityOrder.map((v) => rt('source.' + v)).join(' > ')}
            </Notice>
            {!data.canManage || tab === 'day' ? (
              <DayPanel
                key={day.personId + ':' + day.date}
                ctx={ctx}
                configuration={data}
                initialPerson={day.personId}
                initialDate={day.date}
              />
            ) : tab === 'teams' ? (
              <Teams ctx={ctx} />
            ) : tab === 'new' ? (
              <PlanCreate
                key={withdraw?.id || 'create'}
                ctx={ctx}
                configuration={data}
                withdraw={withdraw}
                onCreated={openPlan}
              />
            ) : tab === 'plan' && planId ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setTab('plans');
                    onPlan('');
                  }}
                >
                  {rt('backToPlans')}
                </Button>
                <PlanDetail
                  key={planId}
                  ctx={ctx}
                  id={planId}
                  onWithdraw={(plan) => {
                    setWithdraw(plan);
                    setTab('new');
                    onPlan('');
                  }}
                  onDay={(personId, date) => {
                    setDay({ personId, date });
                    setTab('day');
                  }}
                />
              </>
            ) : (
              <Plans ctx={ctx} onPlan={openPlan} />
            )}
          </div>
        </RosterOperations>
      )}
    </QueryBody>
  );
}
