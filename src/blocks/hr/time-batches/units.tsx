import type { TimeBatchDetail, TimeBatchUnit } from '@/config/hr/time-batches';
import { Button } from '@/components/ui/button';

import { wt } from '../work-limits/common';
import { WorkLimitButton } from '../work-limits/gateway';
import { bt, Notice, panelClass, Status } from './common';
import { useBatchOperations, type BatchAction } from './use-batches';

export function BatchUnits({
  batch,
  companyId,
  onItems,
}: {
  batch: TimeBatchDetail;
  companyId: string;
  onItems: (id: string) => void;
}) {
  const { run, busy, unresolved } = useBatchOperations();
  const execute = async (unit: TimeBatchUnit, action: BatchAction) => {
    try {
      await run({
        action,
        data: {
          id: batch.id,
          version: batch.version,
          unitId: unit.id,
          unitRevision: unit.revision,
          expectedInputHash: unit.inputHash,
        },
      });
    } catch {
      /* The operation provider displays failure and recovery actions. */
    }
  };
  return (
    <section className={panelClass}>
      <h3 className="text-lg font-semibold">{bt('execution')}</h3>
      <Notice>{bt('executionHelp')}</Notice>
      {!batch.previewComplete && (
        <p className="text-muted-foreground text-sm">{bt('previewRequired')}</p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {batch.units.map((unit, index) => (
          <article key={unit.id} className="space-y-3 rounded-lg border p-4">
            <div className="flex items-center justify-between gap-3">
              <h4 className="font-semibold">
                {bt('unit')} {index + 1}
              </h4>
              <Status value={unit.status} />
            </div>
            <p className="text-sm">
              {bt('included')} {unit.includedCount} / {unit.itemCount} ·{' '}
              {bt('savedTimesheets')} {unit.savedCount} ·{' '}
              {bt('submittedTimesheets')} {unit.submittedCount}
            </p>
            <p className="text-sm">
              {bt('errors')} {unit.errorCount} · {bt('warnings')}{' '}
              {unit.warningCount}
            </p>
            {unit.errorCount > 0 && (unit.canRefresh || batch.canPreview) && (
              <Notice>
                {wt(unit.canRefresh ? 'batchRefreshHelp' : 'batchPreviewHelp')}
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              {(unit.canSave || unit.canSubmit) && (
                <WorkLimitButton
                  companyId={companyId}
                  operation={{
                    action: unit.canSave
                      ? 'batch.unit.save'
                      : 'batch.unit.submit',
                    data: {
                      id: batch.id,
                      version: batch.version,
                      unitId: unit.id,
                      unitRevision: unit.revision,
                      expectedInputHash: unit.inputHash,
                    },
                  }}
                />
              )}
              <Button variant="outline" onClick={() => onItems(unit.id)}>
                {bt('inspectUnit')}
              </Button>
              {unit.canSave && (
                <Button
                  disabled={busy || unresolved || !batch.previewComplete}
                  onClick={() => void execute(unit, 'unit.save')}
                >
                  {bt('saveTimesheets')}
                </Button>
              )}
              {unit.canSubmit && (
                <Button
                  disabled={busy || unresolved || !batch.previewComplete}
                  onClick={() => void execute(unit, 'unit.submit')}
                >
                  {bt('submitTimesheets')}
                </Button>
              )}
              {unit.canRefresh && (
                <Button
                  variant="outline"
                  disabled={busy || unresolved}
                  onClick={() => void execute(unit, 'unit.refresh')}
                >
                  {bt('refreshTargets')}
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
