import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { PlanningConfiguration } from '@/config/hr/roster-planning';
import { ApiError } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';

import { Notice, pt, QueryBody } from './common';
import { ForecastWorkspace } from './forecast';
import { Profiles } from './profiles';
import { RequestEditor } from './request-editor';
import { RunDetail, Runs } from './runs';
import { Qualifications, Skills } from './skills';
import {
  PlanningOperations,
  usePlanningQuery,
  type PlanningContext,
} from './use-planning';

export interface PlanningSelection {
  view:
    | 'runs'
    | 'run'
    | 'new'
    | 'profiles'
    | 'skills'
    | 'qualifications'
    | 'forecast'
    | 'published';
  id: string;
  personId?: string;
}
export function CompanyRosterPlanning({
  ctx,
  initial,
  onSelection,
}: {
  ctx: PlanningContext;
  initial: PlanningSelection;
  onSelection: (v: PlanningSelection) => void;
}) {
  const [selected, setSelected] = useState(initial),
    q = usePlanningQuery<PlanningConfiguration>(ctx, 'configuration');
  const select = (view: PlanningSelection['view'], id = '', personId = '') => {
    const s = { view, id, personId };
    setSelected(s);
    onSelection(s);
  };
  const canManage = !!q.data?.canManage && !q.error && !q.isFetching;
  const accessLost =
    !q.isFetching &&
    (q.data?.canManage === false ||
      (q.error instanceof ApiError &&
        q.error.responseValidated &&
        [401, 403, 404].includes(q.error.httpStatus ?? 0)));
  return (
    <PlanningOperations
      ctx={ctx}
      canManage={canManage}
      accessLost={accessLost}
      onRecovered={(action, r) => {
        if (action.startsWith('run.')) select('run', r.id);
        else if (action.startsWith('profile.')) select('profiles');
        else if (action.startsWith('qualification.')) select('qualifications');
        else select('skills');
      }}
    >
      <QueryBody query={q}>
        {(config) => (
          <div className="space-y-5">
            <Notice>
              {pt(config.canManage ? 'workflowHelp' : 'readProjectionHelp')}
            </Notice>
            <nav className="flex flex-wrap gap-2" aria-label={pt('navigation')}>
              {(config.canManage
                ? ([
                    'runs',
                    'profiles',
                    'skills',
                    'qualifications',
                    'forecast',
                  ] as const)
                : (['forecast'] as const)
              ).map((v) => (
                <Button
                  key={v}
                  variant={selected.view === v ? 'default' : 'outline'}
                  onClick={() => select(v)}
                >
                  {pt(v)}
                </Button>
              ))}
              {config.canManage && (
                <Link
                  className={buttonVariants({ variant: 'outline' })}
                  href={
                    '/hr-scheduling?companyId=' +
                    encodeURIComponent(ctx.companyId)
                  }
                >
                  {pt('manageShifts')}
                </Link>
              )}
            </nav>
            {config.canManage && selected.view === 'runs' ? (
              <Runs
                ctx={ctx}
                onOpen={(id) => select('run', id)}
                onNew={() => select('new')}
              />
            ) : config.canManage && selected.view === 'run' && selected.id ? (
              <RunDetail ctx={ctx} id={selected.id} />
            ) : config.canManage && selected.view === 'new' ? (
              <RequestEditor ctx={ctx} onClose={() => select('runs')} />
            ) : config.canManage && selected.view === 'profiles' ? (
              <Profiles ctx={ctx} />
            ) : config.canManage && selected.view === 'skills' ? (
              <Skills ctx={ctx} />
            ) : config.canManage && selected.view === 'qualifications' ? (
              <Qualifications ctx={ctx} />
            ) : (
              <ForecastWorkspace
                key={
                  ctx.companyId +
                  ':' +
                  (config.canManage ? 'manager' : (config.personId ?? 'team')) +
                  ':' +
                  selected.view +
                  ':' +
                  selected.id
                }
                ctx={ctx}
                config={config}
                initialId={selected.view === 'published' ? selected.id : ''}
                initialPerson={selected.personId}
                onOpen={(id, personId) => {
                  onSelection({
                    view: id ? 'published' : 'forecast',
                    id,
                    personId,
                  });
                }}
              />
            )}
          </div>
        )}
      </QueryBody>
    </PlanningOperations>
  );
}
