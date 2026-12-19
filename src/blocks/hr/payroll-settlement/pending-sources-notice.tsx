import type { PayrollPendingSourceAdvisory } from '@/config/hr/payroll-settlement';
import { localizeHref } from '@/paraglide/runtime.js';

import { Notice, pt } from './common';

/** Counts are advisory snapshots; never render missing or invalid data as zero. */
export function PendingSourcesNotice({
  value,
  companyId,
  personId,
  startOn,
  endOn,
}: {
  companyId: string;
  personId: string;
  startOn: string;
  endOn: string;
  value?: PayrollPendingSourceAdvisory | null;
}) {
  const count = (n: unknown) =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
      ? String(n)
      : pt('pendingSourceUnavailable');
  const company = encodeURIComponent(companyId);
  return (
    <Notice>
      <div className="space-y-2">
        <p>{pt('pendingSourcesHelp')}</p>
        <p>
          {pt('visiblePendingLeave')}: {count(value?.visiblePendingLeave)}
        </p>
        <p>
          {pt('submittedClaimsInMonths')}:{' '}
          {count(value?.submittedClaimsInMonths)}
        </p>
        <p>{pt('pendingSourceNavigationHelp')}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <a
            className="underline underline-offset-4"
            target="_blank"
            rel="noopener noreferrer"
            href={localizeHref(`/hr-leave?companyId=${company}&scope=review`)}
          >
            {pt('openLeaveWorkspace')}
          </a>
          <a
            className="underline underline-offset-4"
            target="_blank"
            rel="noopener noreferrer"
            href={localizeHref(
              `/hr-claims?companyId=${company}&view=pending&personId=${encodeURIComponent(personId)}&startMonth=${encodeURIComponent(startOn.slice(0, 7))}&endMonth=${encodeURIComponent(endOn.slice(0, 7))}`
            )}
          >
            {pt('openClaimsWorkspace')}
          </a>
        </div>
      </div>
    </Notice>
  );
}
