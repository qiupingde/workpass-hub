import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { Link } from '@/core/i18n/navigation';
import type {
  LeaveBalanceDto,
  LeaveBalances,
  LeaveManagementConfiguration,
} from '@/config/hr/leave-management';
import { intlLocale } from '@/config/locale';
import { apiGet } from '@/lib/api-client';
import { displayNumber } from '@/lib/display-intl';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { AccountAmounts } from '../leave-entitlements/accounts';
import { et, Notice } from '../leave-entitlements/common';
import { useEntitlementWrite } from '../leave-entitlements/use-entitlements';
import { stamp, today } from '../workspace/helpers';
import { leaveBalanceAmountKey, leaveLedgerLabelKey } from './accounting-copy';
import { balanceFormatCompatible } from './balance-format';
import type { LeaveCapabilities } from './capabilities';
import {
  Empty,
  ErrorNotice,
  Field,
  lt,
  Minutes,
  panelClass,
  selectClass,
} from './common';
import { leavePersonLabels } from './person-label';
import { unsupportedLeaveText } from './unsupported-format';
import { managementUrl, type SaveManagement } from './use-leave-management';

function BalanceCard({
  row,
  companyId,
  canManage,
  busy,
  save,
}: {
  row: LeaveBalanceDto;
  companyId: string;
  canManage: boolean;
  busy: boolean;
  save: SaveManagement;
}) {
  const [minutes, setMinutes] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  async function adjust(mode: 'adjust' | 'accrue') {
    setError('');
    if (
      !reason.trim() ||
      (mode === 'adjust' &&
        (!Number.isInteger(Number(minutes)) || Number(minutes) === 0))
    ) {
      setError(lt('required'));
      return;
    }
    try {
      await save({
        action: 'entitlement.adjust',
        ...(row.calculationMode === 'roster'
          ? { format: 'roster-v2' as const }
          : {}),
        data: {
          personId: row.personId,
          policyId: row.policyId,
          year: row.year,
          version: row.version,
          mode,
          ...(mode === 'adjust' ? { minutes: Number(minutes) } : {}),
          reason: reason.trim(),
        },
      });
      setMinutes('');
      setReason('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : lt('required'));
    }
  }
  const amounts: Array<[string, number]> =
    row.quotaMode === 'unlimited'
      ? [
          ['reserved', row.reservedMinutes],
          ['used', row.usedMinutes],
        ]
      : [
          ['granted', row.grantedMinutes],
          ['accrued', row.accruedMinutes],
          ['adjusted', row.adjustedMinutes],
          ['reserved', row.reservedMinutes],
          ['used', row.usedMinutes],
        ];
  return (
    <article className={panelClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">
            {configuredText(
              row.policyName,
              row.policyNameTranslations,
              getLocale()
            )}
          </h3>
          <p className="text-muted-foreground mt-1 text-sm">
            {row.personName} · {row.year} · {row.policyCode}
          </p>
        </div>
        <div className="text-right">
          <p className="text-muted-foreground text-xs">{lt('available')}</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {row.quotaMode === 'unlimited' ? (
              lt('unlimitedQuota')
            ) : (
              <>
                {displayNumber(row.availableMinutes, intlLocale(getLocale()))}{' '}
                {lt('minutes')}
              </>
            )}
          </p>
          {row.quotaMode !== 'unlimited' &&
            row.calculationMode !== 'roster' && (
              <p className="text-muted-foreground text-xs">
                {displayNumber(
                  row.availableMinutes / row.dailyMinutes,
                  intlLocale(getLocale()),
                  { maximumFractionDigits: 2 }
                )}{' '}
                {lt('days')}
              </p>
            )}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {amounts.map(([label, amount]) => (
          <div key={label} className="bg-muted/40 rounded-lg p-3">
            <dt className="text-muted-foreground text-xs">
              {lt(leaveBalanceAmountKey(row.quotaMode, label))}
            </dt>
            <dd className="mt-1 text-sm tabular-nums">
              {displayNumber(amount, intlLocale(getLocale()))} {lt('minutes')}
            </dd>
          </div>
        ))}
      </dl>
      {row.accrualDueMinutes > 0 && (
        <p className="text-muted-foreground text-sm leading-6">
          {lt('accrualDue')}: <Minutes value={row.accrualDueMinutes} />.{' '}
          {lt('accrualDueHelp')}
        </p>
      )}
      <details className="space-y-3">
        <summary className="cursor-pointer text-sm font-medium">
          {lt(
            row.quotaMode === 'unlimited' ? 'unlimitedUsageLedger' : 'ledger'
          )}
        </summary>
        {row.ledger.length ? (
          <ul className="max-h-80 space-y-3 overflow-y-auto">
            {row.ledger.map((entry) => (
              <li key={entry.id} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    {lt(leaveLedgerLabelKey(row.quotaMode, entry.kind))}
                  </span>
                  <span className="tabular-nums">
                    {entry.minutes > 0 ? '+' : ''}
                    {displayNumber(entry.minutes, intlLocale(getLocale()))}{' '}
                    {lt('minutes')}
                  </span>
                </div>
                <p className="text-muted-foreground mt-1 whitespace-pre-wrap">
                  {entry.reason}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {stamp(entry.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>{lt('noLedger')}</Empty>
        )}
      </details>
      {row.closedToAccountId && <Notice>{et('legacyClosed')}</Notice>}
      {row.closedToAccountId && (
        <Link
          className={buttonVariants({ variant: 'outline' })}
          href={
            '/hr-leave-entitlements?' +
            new URLSearchParams({ companyId, accountId: row.closedToAccountId })
          }
        >
          {et('openAccount')}
        </Link>
      )}
      {canManage && !row.closedToAccountId && row.quotaMode !== 'unlimited' && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium">
            {lt('adjust')}
          </summary>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void adjust('adjust');
            }}
          >
            <p className="text-muted-foreground text-xs leading-5">
              {lt('adjustHelp')}
            </p>
            <p className="text-muted-foreground text-xs leading-5">
              {lt('adjustRecoveryPrivacy')}
            </p>
            <Field label={lt('adjustMinutes')}>
              <Input
                type="number"
                step={1}
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
                required
                disabled={busy}
              />
            </Field>
            <Field label={lt('adjustReason')}>
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={1000}
                required
                disabled={busy}
              />
            </Field>
            <ErrorNotice error={error} />
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                disabled={
                  busy || !reason.trim() || !minutes || Number(minutes) === 0
                }
              >
                {lt('saveAdjustment')}
              </Button>
              {row.accrualDueMinutes > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !reason.trim()}
                  onClick={() => void adjust('accrue')}
                >
                  {lt('postAccrual')}
                </Button>
              )}
            </div>
          </form>
        </details>
      )}
    </article>
  );
}

export function Balances({
  companyId,
  userId,
  sessionId,
  capability,
  configuration,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  capability: LeaveCapabilities;
  configuration: LeaveManagementConfiguration;
}) {
  const [year, setYear] = useState(today().slice(0, 4));
  const personLabels = leavePersonLabels(configuration.people);
  const [personId, setPersonId] = useState(
    configuration.personId ||
      (configuration.canManage ? configuration.people[0]?.id : '') ||
      ''
  );
  const operations = useEntitlementWrite();
  const write = {
    isPending: operations.busy || operations.unresolved,
    error: null,
    mutateAsync: async (command: Parameters<SaveManagement>[0]) => {
      if (command.action !== 'entitlement.adjust')
        throw Error('Invalid adjustment');
      return operations.run(command.action, command.data, command.format);
    },
  };
  const query = useQuery({
    queryKey: [
      'leave-management',
      userId,
      companyId,
      sessionId,
      capability.selectedFormat,
      capability.roster.read,
      'balances',
      year,
      personId,
    ],
    queryFn: async ({ signal }) => {
      const rosterRead =
        capability.selectedFormat === 'roster-v2' && capability.roster.read;
      const result = await apiGet<LeaveBalances>(
        managementUrl(companyId, 'balances', {
          year,
          quotaSemantics: 'unlimited_v1',
          ...(configuration.canManage ? { personId } : {}),
        }),
        {
          signal,
          ...(rosterRead
            ? { headers: { 'X-WorkPass-Leave-Format': 'roster-v2' } }
            : {}),
        }
      );
      if (!balanceFormatCompatible(result, personId, Number(year), rosterRead))
        throw new Error(unsupportedLeaveText());
      return result;
    },
    enabled: /^\d{4}$/.test(year) && !!personId,
  });
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <Field label={lt('year')}>
          <Input
            className="w-32"
            type="number"
            min={2000}
            max={2100}
            step={1}
            value={year}
            onChange={(event) => setYear(event.target.value)}
            disabled={write.isPending}
          />
        </Field>
        {configuration.canManage && (
          <Field label={lt('person')}>
            <select
              className={selectClass}
              value={personId}
              onChange={(event) => setPersonId(event.target.value)}
              disabled={write.isPending}
            >
              {!configuration.people.length && (
                <option value="">{lt('noPeople')}</option>
              )}
              {configuration.people.map((person) => (
                <option key={person.id} value={person.id}>
                  {personLabels.get(person.id)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Button
          variant="outline"
          disabled={query.isFetching || !personId}
          onClick={() => void query.refetch()}
        >
          {lt('refresh')}
        </Button>
      </div>
      {!!query.data?.items.length && (
        <p className="text-muted-foreground text-sm">{lt('minutesOnly')}</p>
      )}
      <ErrorNotice error={query.error || write.error} />
      {!personId ? (
        <Empty>{lt('noPeople')}</Empty>
      ) : query.isFetching || query.isLoading ? (
        <p role="status">{lt('loading')}</p>
      ) : !query.error &&
        query.data &&
        (query.data.items.length || query.data.fundingAccounts?.length) ? (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {query.data.fundingAccounts?.map((a) => (
            <article key={a.id} className={panelClass}>
              <h3 className="font-semibold">
                {a.personName} ·{' '}
                {configuredText(
                  a.policyName,
                  a.policyNameTranslations,
                  getLocale()
                )}
              </h3>
              <p>
                {et('asOf')}: {a.asOf}
              </p>
              <AccountAmounts account={a} />
              {a.calculationMode !== 'roster' && (
                <Notice>{et('unitsSeparate')}</Notice>
              )}
              <Link
                className={buttonVariants({ variant: 'outline' })}
                href={
                  '/hr-leave-entitlements?' +
                  new URLSearchParams({ companyId, accountId: a.id })
                }
              >
                {et('openAccount')}
              </Link>
            </article>
          ))}
          {query.data.items.map((row) => (
            <BalanceCard
              key={
                row.personId +
                ':' +
                row.policyKey +
                ':' +
                row.year +
                ':' +
                row.version
              }
              row={row}
              companyId={companyId}
              canManage={query.data.canManage}
              busy={write.isPending}
              save={write.mutateAsync}
            />
          ))}
        </div>
      ) : (
        !query.error && <Empty>{lt('noBalances')}</Empty>
      )}
    </div>
  );
}
