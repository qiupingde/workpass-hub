import type { RosterScheduleSource, RosterTarget } from '@/config/hr/roster';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';

import { intervalLabel, Label, rt } from './common';

export function SourceSummary({
  source,
}: {
  source: RosterScheduleSource | null;
}) {
  if (!source) return <p>{rt('notPreviewed')}</p>;
  return (
    <div className="space-y-1 text-sm">
      <strong>
        <Label group="dayStatus" value={source.status} />
      </strong>
      {source.unassignedReason && (
        <p>{rt('unassigned.' + source.unassignedReason)}</p>
      )}
      {source.selected && (
        <>
          <p>
            {rt('source.' + source.selected.kind)} ·{' '}
            {configuredText(
              source.selected.label,
              source.selected.labelTranslations,
              getLocale()
            )}
          </p>
          <p>
            {rt('shiftRevision')}: {source.selected.shiftRevision ?? '—'} ·{' '}
            {rt('planRevision')}: {source.selected.planRevision ?? '—'}
          </p>
        </>
      )}
      <p>
        {rt('topCandidates')}: {source.highestCandidateCount} · {rt('shadowed')}
        : {source.shadowedCandidateCount}
      </p>
    </div>
  );
}
export function TargetSummary({ target }: { target: RosterTarget | null }) {
  if (!target) return <p>{rt('notProvided')}</p>;
  if (target.kind === 'unassigned') return <p>{rt('target.unassigned')}</p>;
  return (
    <div className="text-sm">
      <p className="break-all">
        {rt('shiftReference')}: {target.shiftId}
      </p>
      {target.dayRuleOverride && (
        <p>
          {rt('customDayRule')} ·{' '}
          {intervalLabel(
            target.dayRuleOverride.startMinute,
            target.dayRuleOverride.endMinute
          )}{' '}
          · {rt('breakCount')}: {target.dayRuleOverride.breaks.length}
        </p>
      )}
    </div>
  );
}
