import type { QueryClient } from '@tanstack/react-query';

import type { HrTimesheet } from '@/config/db/hr-operations-schema';
import type { TimesheetActionCapabilities } from '@/config/hr/leave-management';

import { t } from '../workspace/helpers';

export type ConflictSource = { recordType: 'leave' | 'timesheet'; id: string };
export type TimeDetail = HrTimesheet &
  TimesheetActionCapabilities & {
    personName: string;
    siteName: string;
  };
export const ct = (key: string) => t('conflicts.' + key);
export const minuteTime = (value: number) =>
  String(Math.floor(value / 60)).padStart(2, '0') +
  ':' +
  String(value % 60).padStart(2, '0');

export async function refreshConflictRecords(qc: QueryClient) {
  await Promise.all(
    [
      ['hr-conflicts'],
      ['hr-conflict-detail'],
      ['hr-workspace'],
      ['employee-time'],
      ['leave'],
      ['leave-management'],
      ['hr-mobile-inbox'],
    ].map((queryKey) => qc.invalidateQueries({ queryKey }))
  );
}
