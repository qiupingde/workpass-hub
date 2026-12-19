import type { ReactNode } from 'react';

import { t } from './helpers';

/** Do not show a previous month's amounts under a newly edited month. */
export function ProjectSummaryPeriodGate({
  period,
  submitted,
  children,
}: {
  period: string;
  submitted: string;
  children: ReactNode;
}) {
  if (submitted && period !== submitted)
    return <p role="status">{t('projectSalary.summaryMonthChanged')}</p>;
  return children;
}
