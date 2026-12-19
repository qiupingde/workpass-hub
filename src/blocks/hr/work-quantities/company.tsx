import { useState } from 'react';

import type { WorkQuantityConfiguration } from '@/config/hr/work-quantities';
import { Button } from '@/components/ui/button';

import { Notice, qt, QueryBody } from './common';
import { Policies } from './policies';
import { QuantityPreview } from './preview';
import { StatementDetail, Statements } from './statements';
import {
  QuantityOperations,
  useQuantityQuery,
  type QuantityContext,
} from './use-quantities';

export interface QuantitySelection {
  view: 'statements' | 'statement' | 'preview' | 'adjustment' | 'allowance';
  id: string;
}
export function CompanyWorkQuantities({
  ctx,
  initial,
  onSelection,
}: {
  ctx: QuantityContext;
  initial: QuantitySelection;
  onSelection: (v: QuantitySelection) => void;
}) {
  const [selection, setSelection] = useState(initial);
  const config = useQuantityQuery<WorkQuantityConfiguration>(
    ctx,
    'configuration'
  );
  const select = (view: QuantitySelection['view'], id = '') => {
    const value = { view, id };
    setSelection(value);
    onSelection(value);
  };
  return (
    <QuantityOperations
      ctx={ctx}
      onRecovered={(action, result) => {
        select(
          action.startsWith('statement.')
            ? 'statement'
            : action.startsWith('adjustment')
              ? 'adjustment'
              : 'allowance',
          result.id
        );
      }}
    >
      <QueryBody query={config}>
        {(configuration) => (
          <div className="space-y-5">
            <Notice>
              {qt(
                configuration.status === 'not_configured'
                  ? 'notConfigured'
                  : 'configuredHelp'
              )}
            </Notice>
            <nav className="flex flex-wrap gap-2" aria-label={qt('navigation')}>
              <Button
                variant={
                  selection.view === 'statements' ? 'default' : 'outline'
                }
                onClick={() => select('statements')}
              >
                {qt('statements')}
              </Button>
              {configuration.canManage &&
                (['preview', 'adjustment', 'allowance'] as const).map((v) => (
                  <Button
                    key={v}
                    variant={selection.view === v ? 'default' : 'outline'}
                    onClick={() => select(v)}
                  >
                    {qt(
                      v === 'preview'
                        ? 'newStatement'
                        : v === 'adjustment'
                          ? 'adjustmentPolicies'
                          : 'allowancePolicies'
                    )}
                  </Button>
                ))}
            </nav>
            {selection.view === 'statement' && selection.id ? (
              <StatementDetail
                ctx={ctx}
                id={selection.id}
                configuration={configuration}
                onOpen={(id) => select('statement', id)}
              />
            ) : selection.view === 'preview' && configuration.canManage ? (
              <QuantityPreview ctx={ctx} configuration={configuration} />
            ) : ['adjustment', 'allowance'].includes(selection.view) &&
              configuration.canManage ? (
              <Policies
                key={selection.view}
                ctx={ctx}
                kind={selection.view as 'adjustment' | 'allowance'}
                configuration={configuration}
                selected={selection.id}
                onSelect={(id) => select(selection.view, id)}
              />
            ) : (
              <Statements
                ctx={ctx}
                configuration={configuration}
                onOpen={(id) => select('statement', id)}
              />
            )}
          </div>
        )}
      </QueryBody>
    </QuantityOperations>
  );
}
