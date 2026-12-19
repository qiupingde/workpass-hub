import {
  BriefcaseBusiness,
  CalendarClock,
  ChevronDown,
  Clock3,
  Coins,
  FileCheck2,
  FolderOpen,
  Globe,
  HardHat,
  History,
  LayoutDashboard,
  LogOut,
  ScanFace,
  Settings2,
  Users,
  Wallet,
} from 'lucide-react';

import { signOut } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';

import { ct } from '../claims/copy';
import { normalizeHrPath, sidebarLinkVisible } from '../hr-shell-routing';
import { t } from './helpers';
import type { WorkspaceModel } from './model';
import { FinanceTab, Tab, TeamTab } from './types';

export function createNavigation(
  ctx: Pick<
    WorkspaceModel,
    | 'can'
    | 'w'
    | 'setTeamTab'
    | 'setTeamOpen'
    | 'goto'
    | 'teamOpen'
    | 'setFinanceOpen'
    | 'financeOpen'
    | 'tab'
    | 'applications'
    | 'financeTab'
    | 'setFinanceTab'
    | 'setFinanceStatus'
    | 'teamTab'
    | 'session'
  > & { activePath?: string; onNavigate?: () => void; onSignOut?: () => void }
) {
  const {
    can,
    w,
    setTeamTab,
    setTeamOpen,
    goto,
    teamOpen,
    setFinanceOpen,
    financeOpen,
    tab,
    applications,
    financeTab,
    setFinanceTab,
    setFinanceStatus,
    teamTab,
    session,
    activePath,
    onNavigate,
    onSignOut,
  } = ctx;
  const selectedTab = activePath ? undefined : tab;
  const teamNav = [
    { key: 'sites' as TeamTab, visible: can('site.read') },
    { key: 'assignments' as TeamTab, visible: can('site.read') },
    { key: 'members' as TeamTab, visible: can('member.read') },
    { key: 'tags' as TeamTab, visible: can('tag.read') },
    {
      key: 'companySettings' as TeamTab,
      visible: w?.membership?.role === 'admin',
    },
  ].filter((item) => item.visible);
  const selectTeam = (next: TeamTab) => {
    setTeamTab(next);
    setTeamOpen(true);
    goto('team');
  };
  const nav = [
    { key: 'overview' as Tab, icon: LayoutDashboard, visible: true },
    {
      key: 'expiry' as Tab,
      icon: CalendarClock,
      visible: can('application.read'),
    },
    { key: 'people' as Tab, icon: Users, visible: can('person.read') },
    {
      key: 'applications' as Tab,
      icon: BriefcaseBusiness,
      visible: can('application.read'),
    },
    { key: 'time' as Tab, icon: Clock3, visible: can('time.read') },
    { key: 'finance' as Tab, icon: Wallet, visible: can('finance.read') },
    {
      key: 'documents' as Tab,
      icon: FolderOpen,
      visible: can('documents.read'),
    },
    {
      key: 'team' as Tab,
      icon: HardHat,
      visible: teamNav.length > 0,
    },
    { key: 'audit' as Tab, icon: History, visible: can('audit.read') },
  ];
  const sidebar = (
    <>
      <div className="flex items-center gap-3 px-6 pt-7 pb-8">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#85c5b5] text-[#1c3b38]">
          <FileCheck2 className="size-5" />
        </span>
        <div>
          <p className="text-[17px] font-semibold tracking-tight text-white">
            {envConfigs.app_name}
          </p>
          <p className="mt-0.5 text-[10px] tracking-[.13em] text-[#9bb8c0]">
            {t('brandCaption')}
          </p>
        </div>
      </div>
      <div className="px-5">
        <p className="mb-3 px-3 text-[10px] tracking-widest text-[#9bb8c0] uppercase">
          {t('workspace')}
        </p>
        <nav className="space-y-1" data-testid="hr-sidebar-nav">
          {nav
            .filter(
              (n) =>
                n.visible &&
                (!['employee', 'foreman'].includes(w?.membership?.role ?? '') ||
                  n.key === 'overview')
            )
            .map((n) => (
              <div key={n.key}>
                <button
                  onClick={() =>
                    n.key === 'team'
                      ? setTeamOpen(!teamOpen)
                      : n.key === 'finance'
                        ? (setFinanceOpen(!financeOpen), goto('finance'))
                        : goto(n.key)
                  }
                  aria-current={
                    selectedTab === n.key && n.key !== 'team'
                      ? 'page'
                      : undefined
                  }
                  aria-expanded={
                    n.key === 'team'
                      ? teamOpen
                      : n.key === 'finance'
                        ? financeOpen
                        : undefined
                  }
                  aria-controls={
                    n.key === 'team' ? 'team-navigation' : undefined
                  }
                  className={
                    'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-[13px] transition-colors ' +
                    (selectedTab === n.key
                      ? 'bg-[#35565e] font-medium text-white'
                      : 'hover:bg-white/5 hover:text-white')
                  }
                >
                  <n.icon
                    className={
                      'size-[17px] ' +
                      (selectedTab === n.key
                        ? 'text-[#9cd4c3]'
                        : 'text-[#8dabB5]')
                    }
                  />
                  {t(n.key)}
                  {n.key === 'team' && (
                    <ChevronDown
                      className={
                        'ml-auto size-4 transition-transform ' +
                        (teamOpen ? 'rotate-180' : '')
                      }
                    />
                  )}
                  {n.key === 'applications' && applications.length > 0 && (
                    <span className="ml-auto rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
                      {applications.length}
                    </span>
                  )}
                </button>
                {n.key === 'finance' && financeOpen && (
                  <nav
                    aria-label={t('finance')}
                    className="my-2 ml-5 space-y-1 border-l border-white/15 pl-3"
                  >
                    {(
                      [
                        'payrolls',
                        'advances',
                        'allocations',
                        'payments',
                      ] as FinanceTab[]
                    ).map((key) => (
                      <button
                        key={key}
                        className={
                          'block w-full rounded-md px-3 py-2.5 text-left text-xs ' +
                          (selectedTab === 'finance' && financeTab === key
                            ? 'bg-[#35565e] text-[#b6e9d9]'
                            : 'text-[#a9c3cc] hover:bg-white/5')
                        }
                        aria-current={
                          selectedTab === 'finance' && financeTab === key
                            ? 'page'
                            : undefined
                        }
                        onClick={() => {
                          setFinanceTab(key);
                          setFinanceStatus('all');
                          goto('finance');
                        }}
                      >
                        {t(key)}
                      </button>
                    ))}
                  </nav>
                )}
                {n.key === 'team' && teamOpen && (
                  <nav
                    id="team-navigation"
                    aria-label={t('team')}
                    className="my-2 ml-5 space-y-1 border-l border-white/15 pl-3"
                  >
                    {teamNav.map((item) => (
                      <button
                        key={item.key}
                        onClick={() => selectTeam(item.key)}
                        aria-current={
                          selectedTab === 'team' && teamTab === item.key
                            ? 'page'
                            : undefined
                        }
                        className={
                          'block w-full rounded-md px-3 py-2.5 text-left text-xs transition-colors ' +
                          (selectedTab === 'team' && teamTab === item.key
                            ? 'bg-[#35565e] text-[#b6e9d9]'
                            : 'text-[#a9c3cc] hover:bg-white/5 hover:text-white')
                        }
                      >
                        {t('teamNav.' + item.key)}
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            ))}
          {w?.company &&
            (
              [
                {
                  path: '/hr-time-batches',
                  label: t('timeBatch.title'),
                  icon: Clock3,
                },
                {
                  path: '/hr-attendance',
                  label: t('attendance.title'),
                  icon: Clock3,
                },
                {
                  path: '/hr-work-limits',
                  label: t('workLimits.title'),
                  icon: Clock3,
                },
                {
                  path: '/hr-work-quantities',
                  label: t('workQuantities.title'),
                  icon: Coins,
                },
                {
                  path: '/hr-roster-planning',
                  label: t('rosterPlanning.title'),
                  icon: CalendarClock,
                },
                {
                  path: '/hr-leave-entitlements',
                  label: t('entitlements.title'),
                  icon: CalendarClock,
                },
                {
                  path: '/hr-holiday-observances',
                  label: t('holidays.title'),
                  icon: CalendarClock,
                },
                {
                  path: '/hr-payroll-settlement',
                  label: t('payrollSettlement.title'),
                  icon: Wallet,
                },
                {
                  path: '/hr-roster',
                  label: t('roster.title'),
                  icon: CalendarClock,
                },
                {
                  path: '/hr-payroll-adjustments',
                  label: t('payrollAdjustments.title'),
                  icon: Wallet,
                },
                {
                  path: '/hr-scheduling',
                  label: t('scheduling.title'),
                  icon: CalendarClock,
                },
                {
                  path: '/hr-leave',
                  label: t('leave.title'),
                  icon: CalendarClock,
                },
                { path: '/hr-claims', label: ct(0), icon: Coins },
                { path: '/hr-face', label: t('face.title'), icon: ScanFace },
                {
                  path: '/hr/bank-exports',
                  label: t('bankExport.title'),
                  icon: Wallet,
                },
                { path: '/hr/domains', label: t('domains.title'), icon: Globe },
                {
                  path: '/hr/setup',
                  label: t('tenant_templates.title'),
                  icon: Settings2,
                },
              ] as const
            )
              .filter((item) =>
                sidebarLinkVisible(
                  w.permissions,
                  w.membership?.role ?? '',
                  w.membership?.personId ?? null,
                  item.path
                )
              )
              .map((item) => {
                const params = new URLSearchParams({
                  companyId: w.company!.id,
                });
                if (
                  (item.path === '/hr-payroll-settlement' ||
                    item.path === '/hr-payroll-adjustments') &&
                  !can('finance.read')
                )
                  params.set('scope', 'mine');
                const current =
                  !!activePath && normalizeHrPath(activePath) === item.path;
                return (
                  <Link
                    key={item.path}
                    href={item.path + '?' + params.toString()}
                    aria-current={current ? 'page' : undefined}
                    onClick={onNavigate}
                    className={
                      'flex items-center gap-3 rounded-lg px-3 py-3 text-[13px] transition-colors ' +
                      (current
                        ? 'bg-[#35565e] font-medium text-white'
                        : 'hover:bg-white/5 hover:text-white')
                    }
                  >
                    <item.icon
                      className={
                        'size-[17px] shrink-0 ' +
                        (current ? 'text-[#9cd4c3]' : 'text-[#8dabB5]')
                      }
                    />
                    {item.label}
                  </Link>
                );
              })}
        </nav>
      </div>
      <div className="mt-auto px-6 pt-12 pb-6">
        <div className="border-t border-white/10 pt-5">
          <p className="text-xs font-medium text-[#c3d6dc]">{t('singapore')}</p>
          <p className="mt-2 text-[11px] leading-5 text-[#86a3ac]">
            {t('timezone')}
          </p>
          <div className="mt-5 flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs">
              {session.data?.user.name}
            </span>
            <button
              aria-label={t('signOut')}
              onClick={() => (onSignOut ? onSignOut() : void signOut())}
              className="rounded p-1 hover:bg-white/10"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
  return { teamNav, selectTeam, nav, sidebar };
}
