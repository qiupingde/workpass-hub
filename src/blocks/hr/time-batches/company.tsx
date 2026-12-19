import { useEffect, useState } from 'react';

import type { TimeBatchConfiguration } from '@/config/hr/time-batches';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { bt, Empty, QueryBody } from './common';
import { CreateBatch } from './create';
import { BatchDetail } from './detail';
import { BatchList } from './list';
import { recoveryUserPrefix } from './recovery';
import {
  BatchOperations,
  useBatchQuery,
  type BatchContext,
} from './use-batches';

export function CompanyBatches({
  ctx,
  batchId,
  onBatch,
}: {
  ctx: BatchContext;
  batchId: string;
  onBatch: (id: string) => void;
}) {
  const query = useBatchQuery<TimeBatchConfiguration>(ctx, 'configuration');
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (
      (query.data && !query.data.canCreate) ||
      (query.error instanceof ApiError &&
        [401, 403, 404].includes(query.error.httpStatus ?? 0))
    ) {
      try {
        sessionStorage.removeItem(
          recoveryUserPrefix(ctx.userId) + ctx.companyId
        );
      } catch {
        /* No retry is offered without current authority. */
      }
    }
  }, [query.data, query.error, ctx.userId, ctx.companyId]);
  const open = (id: string) => {
    setCreating(false);
    onBatch(id);
  };
  return (
    <QueryBody query={query}>
      {(configuration) =>
        !configuration.canCreate ? (
          <Empty>{bt('notAllowed')}</Empty>
        ) : (
          <BatchOperations ctx={ctx} onRecovered={open}>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={!creating && !batchId ? 'default' : 'outline'}
                onClick={() => open('')}
              >
                {bt('savedBatches')}
              </Button>
              <Button
                variant={creating ? 'default' : 'outline'}
                onClick={() => {
                  onBatch('');
                  setCreating(true);
                }}
              >
                {bt('newBatch')}
              </Button>
            </div>
            {creating ? (
              <CreateBatch
                ctx={ctx}
                configuration={configuration}
                onCreated={open}
              />
            ) : batchId ? (
              <BatchDetail
                key={batchId}
                ctx={ctx}
                id={batchId}
                configuration={configuration}
                onBack={() => open('')}
              />
            ) : (
              <BatchList ctx={ctx} onOpen={open} />
            )}
          </BatchOperations>
        )
      }
    </QueryBody>
  );
}
