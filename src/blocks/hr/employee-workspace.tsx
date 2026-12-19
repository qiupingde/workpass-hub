import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { Bell, CalendarDays, Clock3, RefreshCw, Wallet } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { intlLocale } from '@/config/locale';
import { ApiError, apiGet } from '@/lib/api-client';
import { displayNumber } from '@/lib/display-intl';
import { hrCalendarMonth } from '@/lib/hr-date-display';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { ct } from './claims/copy';
import { useHrShellBridge } from './hr-shell-context';
import { EmployeeContactChange } from './profile-change/employee';
import { EmployeeFamilyPanel } from './profile-change/employee-family';
import {
  familyNavigationNotice,
  useFamilyCorrectionNavigationGuard,
} from './profile-change/family-navigation-guard';
import { WorkLimitLink } from './work-limits/gateway';
import { hours, t, today } from './workspace/helpers';

interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
interface Time {
  id: string;
  date: string;
  siteName: string;
  status: string;
  normalMinutes: number;
  otMinutes: number;
  breakMinutes: number;
}
interface Payroll {
  id: string;
  status: string;
  period: string;
  currency: string;
  grossCents: number;
  otherDeductionsCents: number;
  allocatedCents: number;
  netCents: number;
  paidCents: number;
  unpaidCents: number;
}

export function EmployeeWorkspace({
  userId,
  sessionId,
  userName,
  companyId,
  companies,
  bound,
  personId,
  onCompany,
  onNotifications,
  onSignOut,
}: {
  userId: string;
  sessionId: string;
  userName: string;
  companyId: string;
  companies: { id: string; name: string }[];
  bound: boolean;
  personId: string | null;
  onCompany: (id: string) => void;
  onNotifications: () => void;
  onSignOut: () => void;
}) {
  const [section, setSection] = useState<'timesheets' | 'payrolls'>(
    'timesheets'
  );
  const [month, setMonth] = useState(today().slice(0, 7));
  const [page, setPage] = useState(1);
  const [contactEditing, setContactEditing] = useState(false);
  const [familyEditing, setFamilyEditing] = useState(false);
  useFamilyCorrectionNavigationGuard(familyEditing);
  const shell = useHrShellBridge();
  const publishContactLock = shell?.publishContactLock;
  useEffect(() => {
    publishContactLock?.(contactEditing);
    return () => publishContactLock?.(false);
  }, [contactEditing, publishContactLock]);
  const blockContactNavigation = useCallback(() => true, []);
  const contactBlocker = useBlocker({
    shouldBlockFn: blockContactNavigation,
    disabled: !contactEditing || familyEditing,
    enableBeforeUnload: true,
    withResolver: true,
  });
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const url = (kind: string) =>
    `/api/hr/mobile/${kind}?` +
    new URLSearchParams({
      companyId,
      month,
      page: String(page),
      pageSize: '20',
    });
  // These endpoints derive the person from the authenticated membership. The
  // browser never chooses another employee, nor receives finance draft rows.
  const time = useQuery({
    queryKey: ['employee-time', userId, companyId, month, page],
    queryFn: ({ signal }) => apiGet<Page<Time>>(url('timesheets'), { signal }),
    retry: false,
    gcTime: 0,
    enabled: bound && validMonth && section === 'timesheets',
  });
  const payroll = useQuery({
    queryKey: ['employee-payroll', userId, companyId, month, page],
    queryFn: ({ signal }) => apiGet<Page<Payroll>>(url('payrolls'), { signal }),
    retry: false,
    gcTime: 0,
    enabled: bound && validMonth && section === 'payrolls',
  });
  const active = section === 'timesheets' ? time : payroll;
  const total = active.data?.total ?? 0;

  return (
    <main className="mx-auto min-h-screen max-w-6xl space-y-7 p-5 md:p-10">
      <Dialog
        open={contactBlocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open && contactBlocker.status === 'blocked')
            contactBlocker.reset();
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t('profileChange.leaveTitle')}</DialogTitle>
            <DialogDescription>
              {t('profileChange.leaveHelp')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() =>
                contactBlocker.status === 'blocked' && contactBlocker.reset()
              }
            >
              {t('profileChange.leaveStay')}
            </Button>
            <Button
              onClick={() =>
                contactBlocker.status === 'blocked' && contactBlocker.proceed()
              }
            >
              {t('profileChange.leaveConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div className="space-y-2">
          <p className="text-muted-foreground text-sm">
            {t('employee.welcome')}
          </p>
          <h1 className="text-3xl font-semibold">{userName}</h1>
          <p className="text-muted-foreground max-w-2xl leading-7">
            {t('employee.desktopHelp')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!companyId || contactEditing || familyEditing}
            onClick={onNotifications}
          >
            <Bell aria-hidden="true" />
            {t('notifications.title')}
          </Button>
          <Button
            variant="outline"
            disabled={familyEditing}
            onClick={shell?.requestSignOut ?? onSignOut}
          >
            {t('signOut')}
          </Button>
        </div>
      </header>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex min-w-64 flex-1 flex-col gap-2">
          <span className="text-sm">{t('face.company')}</span>
          <select
            className="bg-card rounded-md border p-3"
            value={companyId}
            disabled={contactEditing || familyEditing}
            onChange={(e) => onCompany(e.target.value)}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {bound && (
          <Link
            href={
              '/hr-payroll-settlement?' +
              new URLSearchParams({ companyId, scope: 'mine' })
            }
            className={buttonVariants({ variant: 'outline', size: 'lg' })}
          >
            <Wallet />
            {t('payrollSettlement.title')}
          </Link>
        )}
        <Link
          href={'/hr-attendance?companyId=' + encodeURIComponent(companyId)}
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <Clock3 />
          {t('attendance.title')}
        </Link>
        {bound && (
          <Link
            href={
              '/hr-payroll-adjustments?' +
              new URLSearchParams({ companyId, scope: 'mine' })
            }
            className={buttonVariants({ variant: 'outline', size: 'lg' })}
          >
            <Wallet />
            {t('payrollAdjustments.title')}
          </Link>
        )}
        <Link
          href={
            '/hr-work-quantities?companyId=' + encodeURIComponent(companyId)
          }
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <Clock3 />
          {t('workQuantities.title')}
        </Link>
        <Link
          href={
            '/hr-roster-planning?companyId=' + encodeURIComponent(companyId)
          }
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <CalendarDays />
          {t('rosterPlanning.title')}
        </Link>
        <Link
          href={'/hr-scheduling?companyId=' + encodeURIComponent(companyId)}
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <CalendarDays />
          {t('scheduling.title')}
        </Link>
        <Link
          href={
            '/hr-leave-entitlements?companyId=' + encodeURIComponent(companyId)
          }
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <CalendarDays />
          {t('entitlements.title')}
        </Link>
        {bound && (
          <Link
            href={
              '/hr-holiday-observances?companyId=' +
              encodeURIComponent(companyId)
            }
            className={buttonVariants({ variant: 'outline', size: 'lg' })}
          >
            <CalendarDays />
            {t('holidays.title')}
          </Link>
        )}
        <Link
          href={'/hr-leave?companyId=' + encodeURIComponent(companyId)}
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <CalendarDays />
          {t('leave.title')}
        </Link>
        <Link
          href={'/hr-claims?companyId=' + encodeURIComponent(companyId)}
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          <Wallet />
          {ct(0)}
        </Link>
      </div>
      {contactEditing && (
        <p role="status" className="text-muted-foreground text-sm leading-6">
          {t('profileChange.employeeSwitchLocked')}
        </p>
      )}
      {familyEditing && (
        <p role="status" className="text-muted-foreground text-sm leading-6">
          {familyNavigationNotice(getLocale())}
        </p>
      )}
      {bound && personId && (
        <EmployeeFamilyPanel
          key={`${userId}:${sessionId}:${companyId}:${personId}`}
          companyId={companyId}
          userId={userId}
          personId={personId}
          sessionId={sessionId}
          onDraftLockChange={setFamilyEditing}
        />
      )}
      {bound && personId && (
        <EmployeeContactChange
          key={`${userId}:${companyId}:${personId}`}
          companyId={companyId}
          userId={userId}
          personId={personId}
          onLockedChange={setContactEditing}
        />
      )}
      {!bound ? (
        <p role="status">{t('leave.unbound')}</p>
      ) : (
        <section className="bg-card space-y-5 rounded-2xl border p-5 md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <nav
              aria-label={t('employee.sections')}
              className="flex flex-wrap gap-2"
            >
              {(['timesheets', 'payrolls'] as const).map((kind) => (
                <Button
                  key={kind}
                  variant={section === kind ? 'default' : 'outline'}
                  aria-pressed={section === kind}
                  onClick={() => {
                    setSection(kind);
                    setPage(1);
                  }}
                >
                  {kind === 'timesheets' ? <Clock3 /> : <Wallet />}
                  {t('employee.' + kind)}
                </Button>
              ))}
            </nav>
            <label className="flex items-center gap-3 text-sm">
              {t('employee.month')}
              <Input
                type="month"
                className="w-44"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            <Button
              variant="outline"
              disabled={active.isFetching || !validMonth}
              onClick={() => void active.refetch()}
            >
              <RefreshCw className={active.isFetching ? 'animate-spin' : ''} />
              {t('face.refresh')}
            </Button>
          </div>
          {section === 'payrolls' && (
            <p className="text-muted-foreground text-sm leading-6">
              {t('employee.payrollHelp')}
            </p>
          )}
          {!validMonth ? (
            <p>{t('employee.chooseMonth')}</p>
          ) : active.isPending || active.isFetching ? (
            <p role="status">{t('loading')}</p>
          ) : active.error ? (
            <div className="space-y-3">
              <p role="alert" className="text-destructive">
                {active.error.message}
              </p>
              {section === 'payrolls' &&
                active.error instanceof ApiError &&
                active.error.responseValidated &&
                active.error.reasonCode === 'payroll_upgrade_required' && (
                  <Link
                    className={buttonVariants({ variant: 'outline' })}
                    href={
                      '/hr-payroll-settlement?' +
                      new URLSearchParams({ companyId, scope: 'mine' })
                    }
                  >
                    {t('payrollSettlement.openWindowPayrolls')}
                  </Link>
                )}
            </div>
          ) : total === 0 ? (
            <p className="text-muted-foreground py-10 text-center">
              {t('employee.empty')}
            </p>
          ) : section === 'timesheets' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b">
                    {[
                      'date',
                      'site',
                      'normal',
                      'overtime',
                      'break',
                      'status',
                    ].map((k) => (
                      <th key={k} className="p-3 font-medium whitespace-nowrap">
                        {t('employee.' + k)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {time.data?.items.map((row) => (
                    <tr key={row.id} className="border-b last:border-0">
                      <td className="p-3 whitespace-nowrap">{row.date}</td>
                      <td className="p-3">{row.siteName}</td>
                      <td className="p-3">{hours(row.normalMinutes)}</td>
                      <td className="p-3">{hours(row.otMinutes)}</td>
                      <td className="p-3">{hours(row.breakMinutes)}</td>
                      <td className="p-3 whitespace-nowrap">
                        {t('status.' + row.status)}
                        <div className="mt-2">
                          <WorkLimitLink
                            companyId={companyId}
                            timesheetId={row.id}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {payroll.data?.items.map((row) => (
                <article
                  key={row.id}
                  className="space-y-4 rounded-xl border p-5"
                >
                  <h2 className="text-lg font-semibold">
                    {hrCalendarMonth(row.period)} · {t('status.' + row.status)}
                  </h2>
                  <dl className="space-y-3">
                    {(
                      [
                        ['gross', row.grossCents],
                        ['deductions', row.otherDeductionsCents],
                        ['advance', row.allocatedCents],
                        ['net', row.netCents],
                        ['paid', row.paidCents],
                        ['unpaid', row.unpaidCents],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">
                          {t('employee.' + label)}
                        </dt>
                        <dd
                          className={
                            label === 'net' || label === 'unpaid'
                              ? 'font-semibold'
                              : ''
                          }
                        >
                          {row.currency}{' '}
                          {displayNumber(value / 100, intlLocale(getLocale()), {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <Link
                    className={buttonVariants({ variant: 'outline' })}
                    href={
                      '/hr-payroll-settlement?' +
                      new URLSearchParams({
                        companyId,
                        scope: 'mine',
                        id: row.id,
                      })
                    }
                  >
                    {t('payrollSettlement.open')}
                  </Link>
                </article>
              ))}
            </div>
          )}
          {validMonth && !active.isPending && !active.error && total > 0 && (
            <div className="flex items-center justify-between gap-3 border-t pt-4">
              <Button
                variant="outline"
                disabled={page === 1 || active.isFetching}
                onClick={() => setPage((p) => p - 1)}
              >
                {t('leave.previous')}
              </Button>
              <span className="text-muted-foreground text-sm">
                {page} / {Math.max(1, Math.ceil(total / 20))}
              </span>
              <Button
                variant="outline"
                disabled={page * 20 >= total || active.isFetching}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('leave.next')}
              </Button>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
