import { CalendarDays, Clock3, Users, Wallet } from 'lucide-react';

import { cn } from '@/lib/utils';

export type WorkspaceModule = 'team' | 'payroll' | 'leave' | 'attendance';

const icons = {
  team: Users,
  payroll: Wallet,
  leave: CalendarDays,
  attendance: Clock3,
};

/** Module identity only: these decorative icons never communicate business status. */
export function WorkspaceModuleIcon({
  kind,
  className,
}: {
  kind: WorkspaceModule;
  className?: string;
}) {
  const Icon = icons[kind];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-2xl border border-[#c6b47d]/30 bg-[#f4f0e5] text-[#28615d] dark:border-[#b9a46b]/25 dark:bg-[#244440] dark:text-[#d8e9de]',
        className
      )}
    >
      <Icon className="size-5" strokeWidth={1.7} focusable="false" />
    </span>
  );
}
