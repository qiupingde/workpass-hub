import type { hrExpirySnooze } from '@/config/db/hr-notification-schema';
import type { Deadline } from '@/lib/hr-deadlines';

/** Pure matching only. Callers must authorize the source and load records by owner. */
export function isExpirySnoozed(
  owner: { companyId: string; userId: string },
  deadline: Deadline,
  snooze: typeof hrExpirySnooze.$inferSelect,
  now: number
): boolean {
  return (
    Number.isSafeInteger(now) &&
    Number.isSafeInteger(snooze.untilAt) &&
    snooze.companyId === owner.companyId &&
    snooze.userId === owner.userId &&
    snooze.personId === deadline.personId &&
    snooze.sourceType === deadline.source.type &&
    snooze.sourceId === deadline.source.id &&
    snooze.deadlineKind === deadline.kind &&
    snooze.dueOn === deadline.date &&
    snooze.clearedAt === null &&
    snooze.untilAt > now
  );
}
