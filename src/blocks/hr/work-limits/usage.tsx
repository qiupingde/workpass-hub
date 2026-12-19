import { useState } from 'react';

import type {
  WorkLimitOperation,
  WorkLimitUsage,
} from '@/config/hr/work-limits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import type { TimeDetail } from '../conflicts/common';
import { useExactQuery } from '../roster/use-roster';
import { UsageSummary } from './assessment';
import { Field, Notice, QueryBody, Section, wt } from './common';
import { OperationPreview } from './evaluations';
import { useWorkLimitsQuery, type WorkLimitsContext } from './use-work-limits';

export function Usage({
  ctx,
  initialId = '',
  onEvaluation,
}: {
  ctx: WorkLimitsContext;
  initialId?: string;
  onEvaluation: (id: string) => void;
}) {
  const [input, setInput] = useState(initialId),
    [id, setId] = useState(initialId),
    [operation, setOperation] = useState<WorkLimitOperation | null>(null);
  const query = useWorkLimitsQuery<WorkLimitUsage>(
    ctx,
    'usage',
    { timesheetId: id },
    !!id
  );
  const record = useExactQuery<{ items: TimeDetail[] }>(
    ctx,
    '/api/hr/mobile/timesheets',
    { id },
    !!id
  );
  return (
    <div className="space-y-4">
      <Section title={wt('usage')}>
        <Notice>{wt('usageHelp')}</Notice>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setId(input.trim());
            setOperation(null);
          }}
        >
          <Field label={wt('timesheetId')}>
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              required
              maxLength={100}
            />
          </Field>
          <Button type="submit" disabled={!input.trim()}>
            {wt('load')}
          </Button>
        </form>
      </Section>
      {id && (
        <>
          <QueryBody query={query}>
            {(value) => <UsageSummary value={value} />}
          </QueryBody>
          <QueryBody query={record}>
            {(data) => {
              const row = data.items.find((r) => r.id === id);
              return row ? (
                <div className="flex flex-wrap gap-2">
                  {row.canSubmit && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        setOperation({
                          action: 'time.submit',
                          data: { id: row.id, version: row.version },
                        })
                      }
                    >
                      {wt('previewSubmit')}
                    </Button>
                  )}
                  {row.canApprove && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        setOperation({
                          action: 'time.approve',
                          data: { id: row.id, version: row.version },
                        })
                      }
                    >
                      {wt('previewApprove')}
                    </Button>
                  )}
                </div>
              ) : (
                <Notice>{wt('notAvailable')}</Notice>
              );
            }}
          </QueryBody>
        </>
      )}
      {operation &&
        !query.isFetching &&
        !query.isError &&
        !record.isFetching &&
        !record.isError && (
          <OperationPreview
            key={JSON.stringify(operation)}
            ctx={ctx}
            operation={operation}
            onEvaluation={onEvaluation}
          />
        )}
    </div>
  );
}
