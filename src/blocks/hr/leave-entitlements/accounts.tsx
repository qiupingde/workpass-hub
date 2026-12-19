import { useState } from 'react';

import type {
  EntitlementAccountSummary,
  EntitlementCycle,
  EntitlementLedgerEvent,
  EntitlementLot,
  EntitlementLotDetail,
  EntitlementPage,
} from '@/config/hr/leave-entitlements';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { stamp } from '../workspace/helpers';
import {
  Empty,
  et,
  Notice,
  Pager,
  Qty,
  QueryBody,
  Reason,
  sourceLabel,
  Summary,
} from './common';
import { PersonPicker } from './pickers';
import { entitlementChildMatches } from './representation';
import { SourceRecord } from './source-record';
import {
  useEntitlementQuery,
  useEntitlementWrite,
  type EntitlementContext,
} from './use-entitlements';

export type EntitlementOpen = (
  view: string,
  id: string,
  personId?: string
) => void;
export function AccountAmounts({
  account: a,
}: {
  account: EntitlementAccountSummary;
}) {
  return (
    <Summary
      rows={(
        [
          'available',
          'granted',
          'reserved',
          'used',
          'expired',
          'revoked',
          'transferredOut',
          'future',
          'dueExpiry',
          'accrualDue',
        ] as const
      ).map((k) => [
        et(k),
        <Qty ticks={a[`${k}Ticks`]} unit={a.unit} scale={a.ticksPerUnit} />,
      ])}
    />
  );
}
export function Accounts({
  ctx,
  canManage,
  personId: initialPerson = '',
  open,
}: {
  ctx: EntitlementContext;
  canManage: boolean;
  personId?: string;
  open: EntitlementOpen;
}) {
  const [personId, setPerson] = useState(initialPerson),
    [page, setPage] = useState(1);
  const q = useEntitlementQuery<EntitlementPage<EntitlementAccountSummary>>(
    ctx,
    'accounts',
    { page: String(page), pageSize: '20', ...(personId ? { personId } : {}) },
    !canManage || !!personId
  );
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">{et('accounts')}</h2>
      {canManage && (
        <PersonPicker
          ctx={ctx}
          value={personId}
          onChange={(id) => {
            setPerson(id);
            setPage(1);
          }}
        />
      )}
      {canManage && !personId ? (
        <Notice>{et('chooseEmployee')}</Notice>
      ) : (
        <QueryBody query={q}>
          {(d) => (
            <>
              {!d.items.length && <Empty>{et('empty')}</Empty>}
              <div className="grid gap-4 lg:grid-cols-2">
                {d.items.map((a) => (
                  <article
                    key={a.id}
                    className="space-y-3 rounded-xl border p-4"
                  >
                    <h3 className="font-semibold">
                      {a.personName} ·{' '}
                      {configuredText(
                        a.policyName,
                        a.policyNameTranslations,
                        getLocale()
                      )}
                    </h3>
                    <p>
                      {et('asOf')}: {a.asOf} · {et('available')}:{' '}
                      <Qty ticks={a.availableTicks} unit={a.unit} />
                    </p>
                    <p>
                      {et('accrualDue')}:{' '}
                      <Qty ticks={a.accrualDueTicks} unit={a.unit} />
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => open('account', a.id)}
                    >
                      {et('openAccount')}
                    </Button>
                  </article>
                ))}
              </div>
              <Pager {...d} onPage={setPage} />
            </>
          )}
        </QueryBody>
      )}
    </section>
  );
}
export function CycleCard({
  cycle: c,
  unit,
}: {
  cycle: EntitlementCycle;
  unit: EntitlementAccountSummary['unit'];
}) {
  return (
    <article className="space-y-3 rounded border p-4">
      <h4 className="font-semibold">
        {c.year} · {et('cycleStatus.' + c.status)} · {et('policyRevision')}{' '}
        {c.policyRevision}
      </h4>
      <Summary
        rows={[
          [et('carryEnabled'), et(c.carryRule.enabled ? 'yes' : 'no')],
          [et('carryRatio'), `${c.carryRule.ratioBasisPoints / 100}%`],
          [
            et('carryCap'),
            c.carryRule.capTicks === null ? (
              et('unlimited')
            ) : (
              <Qty ticks={c.carryRule.capTicks} unit={unit} />
            ),
          ],
          [et('carryMonths'), c.carryRule.validMonths],
          [et('maxGenerations'), c.carryRule.maxGenerations],
          [et('eligible'), <Qty ticks={c.eligibleTicks} unit={unit} />],
          [et('carried'), <Qty ticks={c.carriedTicks} unit={unit} />],
          [et('expired'), <Qty ticks={c.expiredTicks} unit={unit} />],
        ]}
      />
      {c.settledAt && <p>{stamp(c.settledAt)}</p>}
    </article>
  );
}
function AccountRows({
  ctx,
  account: a,
  view,
  open,
}: {
  ctx: EntitlementContext;
  account: EntitlementAccountSummary;
  view: 'lots' | 'ledger' | 'cycles';
  open: EntitlementOpen;
}) {
  const [page, setPage] = useState(1);
  const q = useEntitlementQuery<
    EntitlementPage<EntitlementLot | EntitlementLedgerEvent | EntitlementCycle>
  >(ctx, view, { accountId: a.id, page: String(page), pageSize: '20' });
  return (
    <QueryBody query={q}>
      {(d) => (
        <div className="space-y-4">
          {d.items.some((row) => !entitlementChildMatches(a, row)) ? (
            <Notice>{et('invalidResponse')}</Notice>
          ) : (
            <>
              {!d.items.length && <Empty>{et('empty')}</Empty>}
              {d.items.map((row) =>
                view === 'lots' ? (
                  <article
                    key={row.id}
                    className="space-y-2 rounded border p-4"
                  >
                    {(() => {
                      const l = row as EntitlementLot;
                      return (
                        <>
                          <p>
                            {l.validFrom} → {l.expiresOn || et('noExpiry')} ·{' '}
                            {et('available')}:{' '}
                            <Qty ticks={l.availableTicks} unit={l.unit} />
                          </p>
                          <p>
                            {sourceLabel(l.source)} ·{' '}
                            {et('lotStatus.' + l.status)}
                          </p>
                          <Button
                            variant="outline"
                            onClick={() => open('lot', l.id)}
                          >
                            {et('openLot')}
                          </Button>
                        </>
                      );
                    })()}
                  </article>
                ) : view === 'cycles' ? (
                  <CycleCard
                    key={row.id}
                    cycle={row as EntitlementCycle}
                    unit={a.unit}
                  />
                ) : (
                  <LedgerRow
                    key={row.id}
                    event={row as EntitlementLedgerEvent}
                    open={open}
                  />
                )
              )}
              <Pager {...d} onPage={setPage} />
            </>
          )}
        </div>
      )}
    </QueryBody>
  );
}
function LedgerRow({
  event: e,
  open,
}: {
  event: EntitlementLedgerEvent;
  open: EntitlementOpen;
}) {
  return (
    <article className="space-y-2 rounded border p-4">
      <p>
        {e.description} · {stamp(e.createdAt)}
      </p>
      <Summary
        rows={(
          [
            'granted',
            'reserved',
            'used',
            'expired',
            'revoked',
            'transferredOut',
          ] as const
        ).map((k) => [et(k), <Qty ticks={e[`${k}Delta`]} unit={e.unit} />])}
      />
      {e.managementReason && (
        <p className="whitespace-pre-wrap">{e.managementReason}</p>
      )}
      {e.lotId && (
        <Button variant="outline" onClick={() => open('lot', e.lotId!)}>
          {et('openLot')}
        </Button>
      )}
      <p className="text-muted-foreground text-xs">
        {et('recordId')}: {e.id}
        {e.requestId && ` · ${et('leaveId')}: ${e.requestId}`}
        {e.relatedEventId && ` · ${et('relatedEvent')}: ${e.relatedEventId}`}
        {e.transferId && ` · ${et('transferId')}: ${e.transferId}`}
      </p>
    </article>
  );
}
export function AccountDetail({
  ctx,
  id,
  open,
}: {
  ctx: EntitlementContext;
  id: string;
  open: EntitlementOpen;
}) {
  const [tab, setTab] = useState<'lots' | 'ledger' | 'cycles'>('lots'),
    q = useEntitlementQuery<EntitlementAccountSummary>(ctx, 'account', { id });
  return (
    <QueryBody query={q}>
      {(a) =>
        a.id !== id ? (
          <Notice>{et('invalidResponse')}</Notice>
        ) : (
          <section className="space-y-5">
            <h2 className="text-xl font-semibold">
              {a.personName} ·{' '}
              {configuredText(
                a.policyName,
                a.policyNameTranslations,
                getLocale()
              )}
            </h2>
            <p>
              {et('asOf')}: {a.asOf} · {et('recordId')}: {a.id}
            </p>
            <AccountAmounts account={a} />
            <Notice>{et('postedHelp')}</Notice>
            {a.legacyPolicyKey && <Notice>{et('legacyClosed')}</Notice>}
            {!!a.settlementDueYears.length && (
              <p>
                {et('settlementDue')}: {a.settlementDueYears.join(', ')}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {a.canAccrue && (
                <Button
                  variant="outline"
                  onClick={() => open('accrual', '', a.personId)}
                >
                  {et('accrual')}
                </Button>
              )}
              {a.canMaintain && (
                <Button onClick={() => open('maintenance', a.id)}>
                  {et('maintenance')}
                </Button>
              )}
            </div>
            <nav className="flex flex-wrap gap-2">
              {(['lots', 'ledger', 'cycles'] as const).map((v) => (
                <Button
                  key={v}
                  variant={tab === v ? 'default' : 'outline'}
                  onClick={() => setTab(v)}
                >
                  {et(v)}
                </Button>
              ))}
            </nav>
            <AccountRows
              key={tab}
              ctx={ctx}
              account={a}
              view={tab}
              open={open}
            />
          </section>
        )
      }
    </QueryBody>
  );
}
export function LotDetail({
  ctx,
  id,
  open,
}: {
  ctx: EntitlementContext;
  id: string;
  open: EntitlementOpen;
}) {
  const q = useEntitlementQuery<EntitlementLotDetail>(ctx, 'lot', { id }),
    write = useEntitlementWrite(),
    [reason, setReason] = useState('');
  return (
    <QueryBody query={q}>
      {({ account: a, lot: l, cycle, applicabilityBasis }) =>
        l.id !== id ||
        !entitlementChildMatches(a, l) ||
        (cycle && !entitlementChildMatches(a, cycle)) ? (
          <Notice>{et('invalidResponse')}</Notice>
        ) : (
          <section className="space-y-5">
            <h2 className="text-xl font-semibold">
              {a.personName} ·{' '}
              {configuredText(
                a.policyName,
                a.policyNameTranslations,
                getLocale()
              )}
            </h2>
            <Button variant="outline" onClick={() => open('account', a.id)}>
              {et('openAccount')}
            </Button>
            <Summary
              rows={[
                [et('recordId'), l.id],
                [
                  et('validity'),
                  l.validFrom + ' → ' + (l.expiresOn || et('noExpiry')),
                ],
                [et('status'), et('lotStatus.' + l.status)],
                [et('policyRevision'), l.policyRevision],
                [et('granted'), <Qty ticks={l.grantedTicks} unit={l.unit} />],
                [
                  et('available'),
                  <Qty ticks={l.availableTicks} unit={l.unit} />,
                ],
                [et('reserved'), <Qty ticks={l.reservedTicks} unit={l.unit} />],
                [et('used'), <Qty ticks={l.usedTicks} unit={l.unit} />],
                [et('expired'), <Qty ticks={l.expiredTicks} unit={l.unit} />],
                [et('revoked'), <Qty ticks={l.revokedTicks} unit={l.unit} />],
                [
                  et('transferredOut'),
                  <Qty ticks={l.transferredOutTicks} unit={l.unit} />,
                ],
                [et('carryGeneration'), l.carryGeneration],
              ]}
            />
            {l.parentLotId && (
              <Button
                variant="outline"
                onClick={() => open('lot', l.parentLotId!)}
              >
                {et('parentLot')}
              </Button>
            )}
            <SourceRecord ctx={ctx} source={l.source} />
            {applicabilityBasis && (
              <p className="whitespace-pre-wrap">
                {et('applicabilityBasis')}: {applicabilityBasis}
              </p>
            )}
            {l.managementReason && (
              <p className="whitespace-pre-wrap">
                {et('reason')}: {l.managementReason}
              </p>
            )}
            {cycle && (
              <>
                <Notice>{et('frozenCycle')}</Notice>
                <CycleCard cycle={cycle} unit={l.unit} />
              </>
            )}
            {l.canReverse && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void write
                    .run('grant.reverse', {
                      id: l.id,
                      version: l.version,
                      reason,
                    })
                    .catch(() => {});
                }}
              >
                <Notice>{et('reverseHelp')}</Notice>
                <Reason value={reason} onChange={setReason} />
                <Button
                  type="submit"
                  disabled={!reason.trim() || write.busy || write.unresolved}
                >
                  {et('reverseGrant')}
                </Button>
              </form>
            )}
          </section>
        )
      }
    </QueryBody>
  );
}
