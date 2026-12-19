import { useState } from 'react';

import type { PayrollAdjustmentScope } from '@/config/hr/payroll-adjustments';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { at, Empty, QueryBody, Select } from './common';
import { AdjustmentDetail } from './detail';
import { LeaveSourceAdjustments } from './leave-source';
import {
  adjustmentNavVariant,
  type AdjustmentView,
} from './leave-source-state';
import { AdjustmentList } from './list';
import { AdjustmentPreview } from './preview';
import {
  AdjustmentOperations,
  useAdjustmentQuery,
  type AdjustmentContext,
} from './use-adjustments';

export interface AdjustmentSelection {
  view: AdjustmentView;
  id: string;
  originalPayrollId: string;
  scope?: PayrollAdjustmentScope;
}
export function CompanyAdjustments({
  ctx,
  initial,
  onSelection,
}: {
  ctx: AdjustmentContext;
  initial: AdjustmentSelection;
  onSelection: (value: AdjustmentSelection) => void;
}) {
  const q = useAdjustmentQuery(ctx, 'configuration'),
    [selection, setSelection] = useState(initial),
    [generation, setGeneration] = useState(0);
  const open = (
    view: AdjustmentSelection['view'],
    id = '',
    scope = selection.scope
  ) => {
    const next = { view, id, originalPayrollId: '', scope };
    setSelection(next);
    setGeneration((value) => value + 1);
    onSelection(next);
  };
  const active = !!q.data && !q.error && !q.isFetching;
  const accessLost =
    q.error instanceof ApiError &&
    q.error.responseValidated &&
    [401, 403, 404].includes(q.error.httpStatus ?? 0);
  return (
    <AdjustmentOperations
      ctx={ctx}
      canWrite={
        active && !!q.data && (q.data.canReadManagement || q.data.canReadMine)
      }
      accessLost={accessLost}
      onRecovered={(result, action) =>
        open(
          action.startsWith('leaveSource.') ||
            action.startsWith('cashReturn.source.')
            ? 'leave-source'
            : 'detail',
          result.caseId
        )
      }
    >
      <QueryBody query={q}>
        {(config) => {
          if (!config.canReadManagement && !config.canReadMine)
            return <Empty>{at('notAllowed')}</Empty>;
          const scope: PayrollAdjustmentScope =
            selection.scope === 'mine' && config.canReadMine
              ? 'mine'
              : config.canReadManagement
                ? 'management'
                : 'mine';
          return (
            <div className="space-y-5">
              <nav className="flex flex-wrap gap-2" aria-label={at('title')}>
                <Button
                  variant={adjustmentNavVariant(selection.view, 'list')}
                  onClick={() => open('list', '', scope)}
                >
                  {at('list')}
                </Button>
                {config.canCreate && (
                  <Button
                    variant={adjustmentNavVariant(selection.view, 'new')}
                    onClick={() => open('new', '', 'management')}
                  >
                    {at('newAdjustment')}
                  </Button>
                )}
                {config.canCreate && (
                  <Button
                    variant={adjustmentNavVariant(
                      selection.view,
                      'leave-source'
                    )}
                    onClick={() => open('leave-source', '', 'management')}
                  >
                    {at('leaveSourceTitle')}
                  </Button>
                )}
                <Button variant="outline" onClick={() => void q.refetch()}>
                  {at('refresh')}
                </Button>
              </nav>
              {config.canReadManagement && config.canReadMine && (
                <Select
                  label="scope"
                  value={scope}
                  onChange={(scope) =>
                    open('list', '', scope as PayrollAdjustmentScope)
                  }
                >
                  <option value="management">{at('management')}</option>
                  <option value="mine">{at('mine')}</option>
                </Select>
              )}
              {selection.view === 'leave-source' && config.canCreate ? (
                <LeaveSourceAdjustments
                  key={generation}
                  ctx={ctx}
                  selectedId={selection.id}
                />
              ) : selection.view === 'new' && config.canCreate ? (
                <AdjustmentPreview
                  key={generation}
                  ctx={ctx}
                  config={config}
                  originalPayrollId={selection.originalPayrollId}
                  onClose={() => open('list', '', scope)}
                />
              ) : selection.view === 'detail' && selection.id ? (
                <AdjustmentDetail
                  key={selection.id + ':' + generation + ':' + scope}
                  ctx={ctx}
                  config={config}
                  id={selection.id}
                  scope={scope}
                />
              ) : (
                <AdjustmentList
                  key={scope}
                  ctx={ctx}
                  scope={scope}
                  open={(id) => open('detail', id, scope)}
                />
              )}
            </div>
          );
        }}
      </QueryBody>
    </AdjustmentOperations>
  );
}
