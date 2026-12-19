import {
  CalendarDays,
  CalendarRange,
  Clock3,
  Coins,
  ListChecks,
  MapPin,
  Sparkles,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';

import { ct } from './claims/copy';
import { sidebarLinkVisible } from './hr-shell-routing';
import { WorkLimitLink } from './work-limits/gateway';
import { t } from './workspace/helpers';

const links = [
  { href: '/hr-time-batches', label: 'timeBatch.title', icon: Clock3 },
  { href: '/hr-attendance', label: 'attendance.title', icon: MapPin },
  {
    href: '/hr-leave-entitlements',
    label: 'entitlements.title',
    icon: ListChecks,
  },
  {
    href: '/hr-roster-planning',
    label: 'rosterPlanning.title',
    icon: Sparkles,
  },
  {
    href: '/hr-holiday-observances',
    label: 'holidays.title',
    icon: CalendarDays,
  },
  { href: '/hr-work-quantities', label: 'workQuantities.title', icon: Coins },
  { href: '/hr-scheduling', label: 'scheduling.title', icon: CalendarRange },
  { href: '/hr-leave', label: 'leave.title', icon: CalendarDays },
];

export function ForemanNavigation({
  companyId,
  permissions,
  personId,
}: {
  companyId: string;
  permissions: readonly string[];
  personId: string | null;
}) {
  const visibleLinks = links.filter(({ href }) =>
    sidebarLinkVisible(permissions, 'foreman', personId, href)
  );
  return (
    <nav
      aria-label={t('workspace')}
      className="flex flex-wrap items-start gap-2 [&>a]:h-auto [&>a]:min-h-9 [&>a]:max-w-full [&>a]:py-2 [&>a]:whitespace-normal"
    >
      <WorkLimitLink companyId={companyId} />
      <Link
        href={'/hr-claims?companyId=' + encodeURIComponent(companyId)}
        className={buttonVariants({ variant: 'outline', size: 'sm' })}
      >
        <Coins aria-hidden="true" className="size-4 shrink-0" />
        {ct(0)}
      </Link>
      {visibleLinks.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href + '?companyId=' + encodeURIComponent(companyId)}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}
