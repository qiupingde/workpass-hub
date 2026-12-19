import type { LeavePreview } from '@/config/hr/leave-management';

import { lt, Minutes } from './common';

export function LeaveYearBreakdown({
  entries,
}: {
  entries: NonNullable<LeavePreview['yearBreakdown']>;
}) {
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      {entries.map((entry) => (
        <div key={entry.year} className="flex flex-wrap gap-x-4 gap-y-1">
          <strong>
            {lt('year')}: {entry.year}
          </strong>
          <span>
            {lt('calculatedDuration')}: <Minutes value={entry.chargeMinutes} />
          </span>
          <span>
            {lt('available')}: <Minutes value={entry.availableMinutes} />
          </span>
        </div>
      ))}
    </div>
  );
}
