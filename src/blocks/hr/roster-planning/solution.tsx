import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { RosterSourceDetail } from '@/config/hr/roster';
import type { PlanningChoice, PlanningPage } from '@/config/hr/roster-planning';
import { apiGet } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { intervalLabel } from '../scheduling-workspace/common';
import { Label, Notice, Pager, pt, QueryBody } from './common';
import { usePlanningQuery, type PlanningContext } from './use-planning';
import { planningChoiceSource } from './validation';

export function RunChoices({
  ctx,
  id,
  published,
}: {
  ctx: PlanningContext;
  id: string;
  published: boolean;
}) {
  const [page, setPage] = useState(1);
  const q = usePlanningQuery<PlanningPage<PlanningChoice>>(ctx, 'choices', {
    id,
    page: String(page),
    pageSize: '20',
  });
  return (
    <QueryBody query={q}>
      {(d) => (
        <>
          <Choices
            items={d.items}
            ctx={ctx}
            published={published}
            generatedSnapshot
          />
          <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
        </>
      )}
    </QueryBody>
  );
}
export function Choices({
  items,
  ctx,
  published = false,
  generatedSnapshot = false,
}: {
  items: PlanningChoice[];
  ctx: PlanningContext;
  published?: boolean;
  generatedSnapshot?: boolean;
}) {
  const [source, setSource] = useState<PlanningChoice | null>(null);
  return (
    <div className="space-y-3">
      {generatedSnapshot ? (
        <Notice>{pt('generatedSnapshotHelp')}</Notice>
      ) : published ? (
        <Notice>{pt('publishedSnapshotHelp')}</Notice>
      ) : null}
      {!items.length && <Notice>{pt('noChoices')}</Notice>}
      {items.map((c) => (
        <article key={c.id} className="space-y-2 rounded-lg border p-4">
          <div className="flex flex-wrap justify-between gap-3">
            <strong>
              {c.personName} · {c.businessDate}
            </strong>
            <Label group="choiceKind" value={c.kind} />
          </div>
          <p>
            {c.siteName} · {c.shiftName} · v{c.shiftRevision}
          </p>
          <p className="text-sm">
            {intervalLabel(
              c.effectiveRule.startMinute,
              c.effectiveRule.endMinute
            )}{' '}
            · {pt('breaks')}:{' '}
            {c.effectiveRule.breaks.length
              ? c.effectiveRule.breaks
                  .map((b) => intervalLabel(b.startMinute, b.endMinute))
                  .join(' / ')
              : pt('none')}
          </p>
          {!generatedSnapshot && c.currentLifecycle && (
            <p>
              <Label group="lifecycle" value={c.currentLifecycle} /> ·{' '}
              {c.currentlySelected === null
                ? pt('freshnessUnknown')
                : pt(
                    c.currentlySelected
                      ? 'currentlySelected'
                      : 'noLongerSelected'
                  )}
            </p>
          )}
          {!generatedSnapshot && planningChoiceSource(c) && (
            <Button variant="outline" onClick={() => setSource(c)}>
              {pt('openExactSource')}
            </Button>
          )}
        </article>
      ))}
      {source && planningChoiceSource(source) && (
        <section className="space-y-3 rounded-lg border p-4">
          <Button variant="ghost" onClick={() => setSource(null)}>
            {pt('close')}
          </Button>
          <ExactSource ctx={ctx} choice={source} />
        </section>
      )}
    </div>
  );
}
function ExactSource({
  ctx,
  choice,
}: {
  ctx: PlanningContext;
  choice: PlanningChoice;
}) {
  const params = {
    companyId: ctx.companyId,
    view: 'source',
    personId: choice.personId,
    businessDate: choice.businessDate,
    recordType: planningChoiceSource(choice)!.recordType,
    id: planningChoiceSource(choice)!.id,
  };
  const q = useQuery({
    queryKey: [
      'roster-planning',
      ctx.userId,
      ctx.companyId,
      'exactSource',
      params,
    ],
    queryFn: ({ signal }) =>
      apiGet<RosterSourceDetail>(
        '/api/hr/roster?' + new URLSearchParams(params),
        { signal }
      ),
    retry: false,
    gcTime: 0,
  });
  return (
    <QueryBody query={q}>
      {(d) => (
        <div className="space-y-2">
          <strong>
            {configuredText(
              d.source.label,
              d.source.labelTranslations,
              getLocale()
            )}
          </strong>
          <p>
            {pt('sourceReference')}: {d.source.id}
          </p>
          <p>
            <Label group="lifecycle" value={d.lifecycle} />
          </p>
          {d.rule && (
            <p>{intervalLabel(d.rule.startMinute, d.rule.endMinute)}</p>
          )}
          {d.reason && <p>{d.reason}</p>}
        </div>
      )}
    </QueryBody>
  );
}
