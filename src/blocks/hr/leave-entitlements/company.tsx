import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { Link } from '@/core/i18n/navigation';
import type { EntitlementConfiguration } from '@/config/hr/leave-entitlements';
import type { LeaveManagementConfiguration } from '@/config/hr/leave-management';
import { ApiError, apiGet } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';

import { PolicyEditor } from '../leave-workspace/policy-editor';
import { managementUrl } from '../leave-workspace/use-leave-management';
import {
  AccountDetail,
  Accounts,
  LotDetail,
  type EntitlementOpen,
} from './accounts';
import { Empty, et, Notice, QueryBody } from './common';
import { AccrualEditor, GrantEditor } from './grants';
import { LegacyTransfer } from './legacy-transfer';
import { Maintenance } from './maintenance';
import {
  RequestRevocation,
  RevocationDetail,
  Revocations,
} from './revocations';
import { ExactLeave } from './source-record';
import {
  EntitlementOperations,
  useEntitlementQuery,
  type EntitlementContext,
} from './use-entitlements';
import { entitlementAccrualAccess } from './validation';

export interface EntitlementSelection {
  view: string;
  id: string;
  personId?: string;
}
function Policies({ ctx }: { ctx: EntitlementContext }) {
  const q = useQuery({
    queryKey: [
      'leave-management',
      ctx.userId,
      ctx.companyId,
      'configuration',
      ctx.sessionId,
      ctx.format,
    ],
    queryFn: ({ signal }) =>
      apiGet<LeaveManagementConfiguration>(
        managementUrl(ctx.companyId, 'configuration'),
        {
          signal,
          ...(ctx.format
            ? { headers: { 'X-WorkPass-Leave-Format': ctx.format } }
            : {}),
        }
      ),
    retry: false,
    gcTime: 0,
  });
  return (
    <QueryBody query={q}>
      {(d) =>
        d.canManage ? (
          <div className="space-y-4">
            <Notice>{et('policyHelp')}</Notice>
            <Link
              className={buttonVariants({ variant: 'outline' })}
              href={'/hr-leave?companyId=' + encodeURIComponent(ctx.companyId)}
            >
              {et('leaveSettings')}
            </Link>
            <PolicyEditor companyId={ctx.companyId} configuration={d} />
          </div>
        ) : (
          <Empty>{et('notAllowed')}</Empty>
        )
      }
    </QueryBody>
  );
}
export function CompanyEntitlements({
  ctx,
  initial,
  onSelection,
}: {
  ctx: EntitlementContext;
  initial: EntitlementSelection;
  onSelection: (v: EntitlementSelection) => void;
}) {
  const q = useEntitlementQuery<EntitlementConfiguration>(ctx, 'configuration'),
    [selection, setSelection] = useState(initial),
    d = q.data;
  const open: EntitlementOpen = (view, id, personId) => {
    const v = { view, id, personId };
    setSelection(v);
    onSelection(v);
  };
  const active = !!d && !q.error && !q.isFetching,
    canWrite =
      active && (d.canManage || !!d.personId || d.canReviewRevocations),
    lost =
      q.error instanceof ApiError &&
      q.error.responseValidated &&
      [401, 403, 404].includes(q.error.httpStatus ?? 0);
  return (
    <EntitlementOperations
      ctx={ctx}
      canWrite={canWrite}
      accessLost={lost}
      onRecovered={(action, r) => {
        if (action === 'leave.submit') open('leave', r.id);
        else if (action.startsWith('policy.')) open('policies', '');
        else if (action.startsWith('revocation.')) open('revocation', r.id);
        else open(action.startsWith('grant.') ? 'lot' : 'account', r.id);
      }}
    >
      <QueryBody query={q}>
        {(config) => {
          const management = [
              'policies',
              'grant',
              'maintenance',
              'legacyTransfer',
            ],
            view = selection.view,
            accrualAccess = entitlementAccrualAccess(config);
          const tabs = [
            ...(config.personId || config.canManage ? ['accounts'] : []),
            ...(config.personId || config.canReviewRevocations
              ? ['revocations']
              : []),
            ...(config.canManage
              ? ['policies', 'grant', 'legacyTransfer']
              : []),
            ...(accrualAccess.allowed ? ['accrual'] : []),
          ];
          return (
            <div className="space-y-5">
              <nav className="flex flex-wrap gap-2" aria-label={et('title')}>
                {tabs.map((v) => (
                  <Button
                    key={v}
                    variant={view === v ? 'default' : 'outline'}
                    onClick={() => open(v, '')}
                  >
                    {et(v)}
                  </Button>
                ))}
                <Button variant="outline" onClick={() => void q.refetch()}>
                  {et('refresh')}
                </Button>
              </nav>
              {(management.includes(view) && !config.canManage) ||
              (view === 'accrual' && !accrualAccess.allowed) ? (
                <Empty>{et('notAllowed')}</Empty>
              ) : view === 'policies' ? (
                <Policies ctx={ctx} />
              ) : view === 'grant' ? (
                <GrantEditor ctx={ctx} config={config} />
              ) : view === 'accrual' ? (
                <AccrualEditor
                  key={`${config.canManage}:${config.personId ?? ''}:${selection.personId ?? ''}`}
                  ctx={ctx}
                  config={config}
                  initialPersonId={selection.personId}
                />
              ) : view === 'legacyTransfer' ? (
                <LegacyTransfer ctx={ctx} config={config} />
              ) : view === 'account' && selection.id ? (
                <AccountDetail
                  key={selection.id}
                  ctx={ctx}
                  id={selection.id}
                  open={open}
                />
              ) : view === 'lot' && selection.id ? (
                <LotDetail
                  key={selection.id}
                  ctx={ctx}
                  id={selection.id}
                  open={open}
                />
              ) : view === 'maintenance' && selection.id ? (
                <Maintenance key={selection.id} ctx={ctx} id={selection.id} />
              ) : view === 'leave' && selection.id ? (
                <ExactLeave ctx={ctx} id={selection.id} scope="mine" />
              ) : view === 'revocation' && selection.id ? (
                <RevocationDetail
                  key={selection.id}
                  ctx={ctx}
                  id={selection.id}
                />
              ) : view === 'requestRevocation' && selection.id ? (
                <RequestRevocation
                  key={selection.id}
                  ctx={ctx}
                  id={selection.id}
                  config={config}
                />
              ) : view === 'revocations' &&
                (config.personId || config.canReviewRevocations) ? (
                <Revocations ctx={ctx} config={config} open={open} />
              ) : config.personId || config.canManage ? (
                <Accounts
                  key={`${config.canManage}:${config.personId ?? ''}:${selection.personId ?? ''}`}
                  ctx={ctx}
                  canManage={config.canManage}
                  personId={
                    config.canManage
                      ? selection.personId
                      : (config.personId ?? undefined)
                  }
                  open={open}
                />
              ) : (
                <Empty>{et('notAllowed')}</Empty>
              )}
            </div>
          );
        }}
      </QueryBody>
    </EntitlementOperations>
  );
}
