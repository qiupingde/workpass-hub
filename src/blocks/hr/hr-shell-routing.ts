import { HR_ROLES, type HrRole } from '@/config/hr/permissions';

import type { FinanceTab, Tab, TeamTab } from './workspace/types';

const pages = new Set([
  '/hr',
  '/hr-attendance',
  '/hr-claims',
  '/hr-face',
  '/hr-holiday-observances',
  '/hr-leave',
  '/hr-leave-entitlements',
  '/hr-payroll-adjustments',
  '/hr-payroll-settlement',
  '/hr-roster',
  '/hr-roster-planning',
  '/hr-scheduling',
  '/hr-time-batches',
  '/hr-work-limits',
  '/hr-work-quantities',
  '/hr/bank-exports',
  '/hr/domains',
  '/hr/setup',
]);
const languages = new Set(['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']);
export function normalizeHrPath(path: string): string {
  const raw = path.split(/[?#]/, 1)[0] || '/';
  const segments = raw.split('/').filter(Boolean);
  if (languages.has(segments[0] || '')) segments.shift();
  return '/' + segments.join('/');
}
export function isHrBusinessPath(path: string): boolean {
  return pages.has(normalizeHrPath(path));
}
const tabs: Tab[] = [
  'overview',
  'expiry',
  'people',
  'applications',
  'time',
  'finance',
  'documents',
  'team',
  'audit',
];
const teams: TeamTab[] = [
  'sites',
  'assignments',
  'members',
  'tags',
  'companySettings',
];
const finances: FinanceTab[] = [
  'payrolls',
  'advances',
  'allocations',
  'payments',
];
export function parseHrHomeSelection(search: string): {
  tab: Tab;
  teamTab: TeamTab;
  financeTab: FinanceTab;
} {
  const q = new URLSearchParams(search),
    tab = q.get('tab'),
    team = q.get('teamTab'),
    finance = q.get('financeTab');
  return {
    tab: tabs.includes(tab as Tab) ? (tab as Tab) : 'overview',
    teamTab: teams.includes(team as TeamTab) ? (team as TeamTab) : 'sites',
    financeTab: finances.includes(finance as FinanceTab)
      ? (finance as FinanceTab)
      : 'payrolls',
  };
}
export function hrHomePath(
  companyId: string,
  tab: Tab,
  teamTab: TeamTab,
  financeTab: FinanceTab
): string {
  const q = new URLSearchParams();
  if (companyId) q.set('companyId', companyId);
  q.set('tab', tabs.includes(tab) ? tab : 'overview');
  if (tab === 'team' && teams.includes(teamTab)) q.set('teamTab', teamTab);
  if (tab === 'finance' && finances.includes(financeTab))
    q.set('financeTab', financeTab);
  return '/hr?' + q.toString();
}
type Bootstrap = {
  user?: { id?: string } | null;
  company?: { id?: string } | null;
  companies?: Array<{ id?: string }>;
  membership?: { id?: string; role?: string; personId?: string | null } | null;
  permissions?: unknown;
};
export function validSidebarIdentity(
  sessionUserId: string,
  requestedCompanyId: string,
  boot: Bootstrap | null | undefined
): boolean {
  return (
    !!sessionUserId &&
    boot?.user?.id === sessionUserId &&
    !!boot.company?.id &&
    (!requestedCompanyId || requestedCompanyId === boot.company.id) &&
    !!boot.membership?.id &&
    HR_ROLES.includes(boot.membership.role as HrRole) &&
    Array.isArray(boot.permissions) &&
    boot.permissions.every((x: unknown) => typeof x === 'string') &&
    Array.isArray(boot.companies) &&
    boot.companies.some((c) => c.id === boot.company?.id)
  );
}
/** A company-less account is a valid onboarding state, not an identity error. */
export function validEmptySidebarIdentity(
  userId: string,
  requestedCompanyId: string | null,
  urlCompanyId: string | null,
  boot: Bootstrap | null | undefined
): boolean {
  return (
    !!userId &&
    requestedCompanyId === '' &&
    !urlCompanyId &&
    boot?.user?.id === userId &&
    boot.company === null &&
    boot.membership === null &&
    Array.isArray(boot.companies) &&
    boot.companies.length === 0 &&
    Array.isArray(boot.permissions) &&
    boot.permissions.length === 0
  );
}
/** Only display the response for the current authenticated session and selected tenant. */
export function canShowSidebar(input: {
  sessionPending: boolean;
  sessionError: unknown;
  userId: string;
  requestedCompanyId: string | null;
  urlCompanyId?: string | null;
  querySuccess: boolean;
  queryFetching: boolean;
  bootstrap: Bootstrap | null | undefined;
}): boolean {
  return (
    !input.sessionPending &&
    !input.sessionError &&
    input.requestedCompanyId !== null &&
    (!input.urlCompanyId || input.urlCompanyId === input.requestedCompanyId) &&
    input.querySuccess &&
    !input.queryFetching &&
    validSidebarIdentity(
      input.userId,
      input.requestedCompanyId,
      input.bootstrap
    )
  );
}
/** Visibility is advisory; every destination still checks authoritative server permissions. */
export function sidebarLinkVisible(
  permissions: readonly string[],
  role: string,
  personId: string | null,
  key: string
): boolean {
  const can = (p: string) => permissions.includes(p),
    self = !!personId && can('self.read');
  switch (key) {
    case '/hr-time-batches':
      return can('time.write');
    case '/hr-attendance':
      return (
        can('time.read') ||
        can('time.write') ||
        (!!personId && can('self.clock'))
      );
    case '/hr-work-limits':
      return (
        can('time.read') ||
        can('work_limits.manage') ||
        can('work_limits.review')
      );
    case '/hr-work-quantities':
      return (
        can('work_quantities.manage') ||
        (role === 'foreman' && can('attendance.review')) ||
        self
      );
    case '/hr-roster-planning':
      return (
        can('schedule.manage') ||
        role === 'foreman' ||
        (role === 'employee' && self)
      );
    case '/hr-leave-entitlements':
      return can('leave.entitlement') || self;
    case '/hr-holiday-observances':
      return can('holiday.manage') || self;
    case '/hr-payroll-settlement':
    case '/hr-payroll-adjustments':
      return can('finance.read') || self;
    case '/hr-roster':
      return can('schedule.manage');
    case '/hr-scheduling':
      return can('schedule.manage') || self || role === 'foreman';
    case '/hr-leave':
      return self || can('leave.approve') || can('leave.entitlement');
    case '/hr-claims':
      return (
        self ||
        (['admin', 'hr', 'foreman'].includes(role) && can('leave.approve')) ||
        (role === 'finance' && can('finance.read')) ||
        (['admin', 'hr'].includes(role) &&
          (can('leave.manage') || can('person.write')))
      );
    case '/hr-face':
      return can('face.manage');
    case '/hr/domains':
      return can('company.domains.manage');
    case '/hr/setup':
      return (
        can('tenant.templates.manage') ||
        can('tenant.roles.manage') ||
        can('organization.manage')
      );
    case '/hr/bank-exports':
      return can('bankExport.read');
    default:
      return false;
  }
}
