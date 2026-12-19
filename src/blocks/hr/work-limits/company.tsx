import { useEffect, useState } from 'react';

import type {
  WorkLimitConfiguration,
  WorkLimitOperation,
} from '@/config/hr/work-limits';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { Notice, QueryBody, wt } from './common';
import { EvaluationDetail, Evaluations, OperationPreview } from './evaluations';
import { ExceptionDetail, Exceptions } from './exceptions';
import { Policies } from './policies';
import { Usage } from './usage';
import {
  useWorkLimitExecuted,
  useWorkLimitsQuery,
  workLimitRecoveryUserPrefix,
  WorkLimitsOperations,
  type WorkLimitsContext,
} from './use-work-limits';

export type WorkLimitSelection = {
  view:
    | 'usage'
    | 'policies'
    | 'evaluations'
    | 'exceptions'
    | 'evaluation'
    | 'exception'
    | 'operation';
  id: string;
};
export function CompanyWorkLimits({
  ctx,
  initial,
  operation,
  onSelection,
}: {
  ctx: WorkLimitsContext;
  initial?: WorkLimitSelection;
  operation?: WorkLimitOperation;
  onSelection?: (s: WorkLimitSelection) => void;
}) {
  const query = useWorkLimitsQuery<WorkLimitConfiguration>(
    ctx,
    'configuration'
  );
  const [selection, setSelection] = useState<WorkLimitSelection>(
    initial ?? { view: operation ? 'operation' : 'usage', id: '' }
  );
  const [operationDone, setOperationDone] = useState(false);
  useWorkLimitExecuted(ctx.companyId, () => setOperationDone(true));
  const select = (view: WorkLimitSelection['view'], id = '') => {
    const next = { view, id };
    setSelection(next);
    onSelection?.(next);
  };
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403, 404].includes(query.error.httpStatus ?? 0)
    ) {
      try {
        sessionStorage.removeItem(
          workLimitRecoveryUserPrefix(ctx.userId) + ctx.companyId
        );
      } catch {}
    }
  }, [query.error, ctx.userId, ctx.companyId]);
  return (
    <QueryBody query={query}>
      {(config) =>
        config.userId !== ctx.userId || config.companyId !== ctx.companyId ? (
          <Notice>{wt('identityChanged')}</Notice>
        ) : (
          <WorkLimitsOperations
            ctx={ctx}
            onRecovered={(action, result) => {
              if (action === 'evaluation.create')
                select('evaluation', String(result.id));
              else if (action.startsWith('exception.'))
                select('exception', String(result.id));
              else if (action.startsWith('policy.')) select('policies');
            }}
          >
            <div className="space-y-5">
              <p>
                {wt('timezone')}: {config.timezone}
              </p>
              <Notice>
                {wt(
                  config.status === 'not_configured'
                    ? 'notConfiguredHelp'
                    : 'configuredHelp'
                )}
              </Notice>
              <nav className="flex flex-wrap gap-2 border-b pb-4">
                {(
                  [
                    'usage',
                    ...(config.canManage ? ['policies'] : []),
                    ...(config.canEvaluate || config.canReview
                      ? ['evaluations', 'exceptions']
                      : []),
                  ] as WorkLimitSelection['view'][]
                ).map((tab) => (
                  <Button
                    key={tab}
                    variant={selection.view === tab ? 'default' : 'outline'}
                    onClick={() => select(tab)}
                  >
                    {wt(tab)}
                  </Button>
                ))}
                {operation && !operationDone && config.canEvaluate && (
                  <Button
                    variant={
                      selection.view === 'operation' ? 'default' : 'outline'
                    }
                    onClick={() => select('operation')}
                  >
                    {wt('originalOperation')}
                  </Button>
                )}
              </nav>
              {selection.view === 'policies' && config.canManage ? (
                <Policies ctx={ctx} configuration={config} />
              ) : selection.view === 'operation' &&
                operation &&
                !operationDone &&
                config.canEvaluate ? (
                <OperationPreview
                  ctx={ctx}
                  operation={operation}
                  onEvaluation={(id) => select('evaluation', id)}
                />
              ) : selection.view === 'evaluation' && selection.id ? (
                <EvaluationDetail
                  key={selection.id}
                  ctx={ctx}
                  id={selection.id}
                  onException={(id) => select('exception', id)}
                />
              ) : selection.view === 'exception' && selection.id ? (
                <ExceptionDetail
                  key={selection.id}
                  ctx={ctx}
                  id={selection.id}
                  timeZone={config.timezone}
                />
              ) : selection.view === 'evaluations' &&
                (config.canEvaluate || config.canReview) ? (
                <Evaluations
                  ctx={ctx}
                  canReview={config.canReview}
                  onOpen={(id) => select('evaluation', id)}
                  timeZone={config.timezone}
                />
              ) : selection.view === 'exceptions' &&
                (config.canEvaluate || config.canReview) ? (
                <Exceptions
                  ctx={ctx}
                  canReview={config.canReview}
                  onOpen={(id) => select('exception', id)}
                  timeZone={config.timezone}
                />
              ) : (
                <Usage
                  key={selection.id}
                  ctx={ctx}
                  initialId={selection.view === 'usage' ? selection.id : ''}
                  onEvaluation={(id) => select('evaluation', id)}
                />
              )}
            </div>
          </WorkLimitsOperations>
        )
      }
    </QueryBody>
  );
}
