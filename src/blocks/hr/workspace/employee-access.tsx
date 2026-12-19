import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { PersonCombobox } from '@/components/hr/person-combobox';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { useEmployeeIssueRecovery } from './employee-issue-recovery';
import { EmployeeIssueRecoveryPanel } from './employee-issue-recovery-panel';
import { useEmployeeResetRecovery } from './employee-reset-recovery';
import { EmployeeResetRecoveryPanel } from './employee-reset-recovery-panel';
import { Panel } from './primitives';

type Settings = { publicCode: string; enabled: boolean; version: number };
type EmployeeChoice = {
  id: string;
  fullName: string;
  personnelCode: string;
  version: number;
};
const employeeSearchResponse = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        fullName: z.string(),
        personnelCode: z.string(),
        version: z.number().int().positive(),
      })
    )
    .max(50),
  hasMore: z.boolean(),
  page: z.number().int().positive(),
});
export function parseEmployeeAccessSearch(response: unknown, page: number) {
  const parsed = employeeSearchResponse.safeParse(response);
  return parsed.success && parsed.data.page === page ? parsed.data : null;
}
const summaryResponse = z.object({
  format: z.literal('employee-access-v2'),
  issueRecoveryVersion: z.number().int().optional(),
  resetRecoveryVersion: z.number().int().optional(),
  settings: z.object({
    companyId: z.string(),
    publicCode: z.string(),
    enabled: z.boolean(),
    version: z.number().int().nonnegative(),
  }),
});
const personAccessResponse = z.object({
  format: z.literal('employee-access-person-v2'),
  companyId: z.string(),
  personId: z.string(),
  account: z
    .object({
      personId: z.string(),
      employeeNumber: z.string(),
      requiresPasswordChange: z.boolean(),
      managedAccount: z.boolean(),
      membershipId: z.string().nullable(),
      membershipVersion: z.number().int().positive().nullable(),
      membershipActive: z.boolean().nullable(),
      selfPayslipEnabled: z.boolean().nullable(),
    })
    .nullable(),
  member: z
    .object({
      personId: z.string(),
      membershipId: z.string(),
      membershipVersion: z.number().int().positive(),
      membershipActive: z.boolean(),
      selfPayslipEnabled: z.boolean(),
    })
    .nullable(),
  unbound: z
    .object({
      available: z.literal(true),
      enabled: z.boolean(),
      version: z.number().int().nonnegative(),
    })
    .nullable(),
});
export function parseEmployeeAccessPerson(
  response: unknown,
  companyId: string,
  personId: string
) {
  const parsed = personAccessResponse.safeParse(response);
  if (
    !parsed.success ||
    parsed.data.companyId !== companyId ||
    parsed.data.personId !== personId ||
    (parsed.data.account && parsed.data.account.personId !== personId) ||
    (parsed.data.member && parsed.data.member.personId !== personId) ||
    (parsed.data.member && parsed.data.unbound) ||
    (parsed.data.account?.membershipId &&
      (!parsed.data.member ||
        parsed.data.account.membershipId !== parsed.data.member.membershipId ||
        parsed.data.account.membershipVersion !==
          parsed.data.member.membershipVersion ||
        parsed.data.account.membershipActive !==
          parsed.data.member.membershipActive ||
        parsed.data.account.selfPayslipEnabled !==
          parsed.data.member.selfPayslipEnabled))
  )
    return null;
  return parsed.data;
}
const issuedResponse = z
  .object({
    personId: z.string().min(1).max(100),
    employeeNumber: z.string().min(1).max(32),
    initialPassword: z.string().min(1).max(200).nullable(),
    requiresPasswordChange: z.boolean(),
    alreadyIssued: z.boolean(),
    recovered: z.boolean().optional(),
    createdNewAccount: z.boolean().optional(),
  })
  .passthrough();
type Issued = z.infer<typeof issuedResponse>;

export function EmployeeAccessPanel({
  companyId,
  admin,
}: {
  companyId: string;
  admin: boolean;
}) {
  const session = useSession();
  if (session.isPending)
    return <p role="status">{m['hr.employee_access.loading']()}</p>;
  const userId = session.error ? '' : (session.data?.user.id ?? '');
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  return (
    <EmployeeAccessIdentityBoundary
      companyId={companyId}
      admin={admin}
      userId={userId}
      sessionId={sessionId}
    />
  );
}

/** Remount on identity change so credentials, selection, and pending mutations cannot cross sessions. */
export function EmployeeAccessIdentityBoundary({
  companyId,
  admin,
  userId,
  sessionId,
}: {
  companyId: string;
  admin: boolean;
  userId: string;
  sessionId: string;
}) {
  if (!companyId || !userId || !sessionId)
    return (
      <p role="alert">{m['hr.employee_access.access_status_unavailable']()}</p>
    );
  return (
    <EmployeeAccessForSession
      key={JSON.stringify([companyId, userId, sessionId])}
      companyId={companyId}
      admin={admin}
      userId={userId}
      sessionId={sessionId}
    />
  );
}

function EmployeeAccessForSession({
  companyId,
  admin,
  userId,
  sessionId,
}: {
  companyId: string;
  admin: boolean;
  userId: string;
  sessionId: string;
}) {
  const client = useQueryClient();
  const [denied, setDenied] = useState(false);
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [storageProblem, setStorageProblem] = useState(false);
  const issueLock = useRef(false);
  const recovery = useEmployeeIssueRecovery(companyId, userId);
  const resetRecovery = useEmployeeResetRecovery(companyId, userId);
  const [resetKey, setResetKey] = useState<string | null>(null);
  const [resetStorageProblem, setResetStorageProblem] = useState(false);
  const resetLock = useRef(false);
  const allowedRef = useRef(true);
  const liveCompany = useRef<string | null>(companyId);
  useEffect(() => {
    liveCompany.current = companyId;
    return () => {
      liveCompany.current = null;
    };
  }, [companyId]);
  const query = useQuery({
    queryKey: ['hr-employee-access-summary', companyId, userId, sessionId],
    enabled: !denied,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const raw = await apiGet<unknown>(
        `/api/hr/employee-access?${new URLSearchParams({ companyId, view: 'summary' })}`,
        { signal }
      );
      const parsed = summaryResponse.safeParse(raw);
      if (!parsed.success || parsed.data.settings.companyId !== companyId)
        throw new Error(m['hr.employee_access.access_status_unavailable']());
      return parsed.data;
    },
  });
  const [publicCode, setPublicCode] = useState(''),
    [enabled, setEnabled] = useState(false),
    [personId, setPersonId] = useState(''),
    [issued, setIssued] = useState<Issued | null>(null),
    [resetReason, setResetReason] = useState(''),
    [confirmReset, setConfirmReset] = useState(false);
  const [personSearch, setPersonSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [peoplePage, setPeoplePage] = useState(1);
  const [selected, setSelected] = useState<EmployeeChoice | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(personSearch), 250);
    return () => clearTimeout(timer);
  }, [personSearch]);
  const peopleQuery = useQuery({
    queryKey: [
      'hr-employee-access-people',
      companyId,
      userId,
      sessionId,
      debouncedSearch,
      peoplePage,
    ],
    enabled: !denied,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await apiGet<unknown>(
        `/api/hr/employee-access?${new URLSearchParams({ companyId, peopleSearch: debouncedSearch, peoplePage: String(peoplePage) })}`,
        { signal }
      );
      const parsed = parseEmployeeAccessSearch(response, peoplePage);
      if (!parsed)
        throw new Error(m['hr.employee_access.people_search_unavailable']());
      return parsed;
    },
  });
  const detailQuery = useQuery({
    queryKey: [
      'hr-employee-access-person',
      companyId,
      userId,
      sessionId,
      personId,
    ],
    gcTime: 0,
    retry: false,
    enabled: !denied && !!selected && selected.id === personId,
    queryFn: async ({ signal }) => {
      const raw = await apiGet<unknown>(
        `/api/hr/employee-access?${new URLSearchParams({ companyId, view: 'person', personId })}`,
        { signal }
      );
      const parsed = parseEmployeeAccessPerson(raw, companyId, personId);
      if (!parsed)
        throw new Error(m['hr.employee_access.access_status_unavailable']());
      return parsed;
    },
    staleTime: 0,
  });
  useEffect(() => {
    if (query.data) {
      setPublicCode(query.data.settings.publicCode);
      setEnabled(query.data.settings.enabled);
    }
  }, [query.data]);
  useEffect(() => {
    setIssued(null);
    setPersonId('');
    setSelected(null);
    setPersonSearch('');
    setDebouncedSearch('');
    setPeoplePage(1);
    setConfirmReset(false);
    setResetReason('');
  }, [companyId]);
  const configure = useMutation({
    mutationFn: (input: { companyId: string; data: Settings }) =>
      apiPost('/api/hr/employee-access', {
        ...input,
        expectedSessionId: sessionId,
        action: 'configure',
      }),
    onSuccess: (_, input) => {
      if (liveCompany.current === input.companyId && allowedRef.current)
        return query.refetch();
    },
  });
  const issue = useMutation({
    gcTime: 0,
    mutationFn: async (input: {
      companyId: string;
      personId: string;
      version: number;
      requestKey: string;
    }) => {
      const value = await apiPost<unknown>('/api/hr/employee-access', {
        companyId: input.companyId,
        expectedSessionId: sessionId,
        action: 'issue',
        data: {
          personId: input.personId,
          version: input.version,
          idempotencyKey: input.requestKey,
        },
      });
      const parsed = issuedResponse.parse(value);
      if (
        parsed.personId !== input.personId ||
        (parsed.recovered && parsed.initialPassword !== null)
      )
        throw new Error('Employee access response is inconsistent.');
      return parsed;
    },
    onSuccess: async (value, input) => {
      if (liveCompany.current !== input.companyId || !allowedRef.current)
        return;
      if (!value.recovered) {
        setIssued(value);
        setIssuedKey(input.requestKey);
      }
      await query.refetch();
      await client.invalidateQueries({
        predicate: (q) =>
          q.queryKey.some((k) => typeof k === 'string' && k.includes('hr')),
      });
    },
    onError: (_, input) =>
      client.invalidateQueries({
        queryKey: [
          'hr-employee-access-person',
          input.companyId,
          userId,
          sessionId,
          input.personId,
        ],
      }),
    onSettled: () => {
      issueLock.current = false;
    },
  });
  const reset = useMutation({
    gcTime: 0,
    mutationFn: async (input: {
      companyId: string;
      personId: string;
      version: number;
      reason: string;
      requestKey: string;
    }) => {
      const value = issuedResponse.parse(
        await apiPost<unknown>('/api/hr/employee-access', {
          companyId: input.companyId,
          expectedSessionId: sessionId,
          action: 'reset',
          data: {
            personId: input.personId,
            version: input.version,
            reason: input.reason,
            idempotencyKey: input.requestKey,
          },
        })
      );
      if (
        value.personId !== input.personId ||
        (value.recovered && value.initialPassword !== null)
      )
        throw new Error('Employee access response is inconsistent.');
      return value;
    },
    onSuccess: async (value, input) => {
      if (liveCompany.current !== input.companyId || !allowedRef.current)
        return;
      setConfirmReset(false);
      setResetReason('');
      if (!value.recovered) {
        setIssued(value);
        setResetKey(input.requestKey);
      }
      await query.refetch();
      await client.invalidateQueries({
        queryKey: [
          'hr-employee-access-person',
          input.companyId,
          userId,
          sessionId,
          input.personId,
        ],
      });
    },
    onError: (_, input) => {
      setConfirmReset(false);
      setResetReason('');
      return client.invalidateQueries({
        queryKey: [
          'hr-employee-access-person',
          input.companyId,
          userId,
          sessionId,
          input.personId,
        ],
      });
    },
    onSettled: () => {
      resetLock.current = false;
    },
  });
  const payslipAccess = useMutation({
    mutationFn: (input: {
      companyId: string;
      personId: string;
      membershipId: string;
      version: number;
      enabled: boolean;
    }) =>
      apiPost('/api/hr/employee-access', {
        companyId: input.companyId,
        expectedSessionId: sessionId,
        action: 'payslipAccess',
        data: {
          personId: input.personId,
          membershipId: input.membershipId,
          version: input.version,
          enabled: input.enabled,
        },
      }),
    onSettled: (_, __, input) => {
      return client.invalidateQueries({
        queryKey: [
          'hr-employee-access-person',
          input.companyId,
          userId,
          sessionId,
          input.personId,
        ],
      });
    },
  });
  const detail =
    !detailQuery.isFetching && !detailQuery.error
      ? detailQuery.data
      : undefined;
  const current = detail?.account;
  const member = detail?.member;
  const unboundPolicy = detail?.unbound;
  const setUnboundPolicy = useMutation({
    mutationFn: (input: {
      companyId: string;
      personId: string;
      version: number;
      enabled: boolean;
    }) =>
      apiPost('/api/hr/employee-access', {
        companyId: input.companyId,
        expectedSessionId: sessionId,
        action: 'unboundPayslipAccess',
        data: {
          personId: input.personId,
          version: input.version,
          enabled: input.enabled,
        },
      }),
    onSettled: async (_, __, input) => {
      await client.invalidateQueries({
        queryKey: [
          'hr-employee-access-person',
          input.companyId,
          userId,
          sessionId,
          input.personId,
        ],
      });
    },
  });
  const authorizationError = [
    query.error,
    peopleQuery.error,
    detailQuery.error,
    configure.error,
    issue.error,
    reset.error,
    payslipAccess.error,
    setUnboundPolicy.error,
  ].some(
    (error) =>
      error instanceof ApiError &&
      error.responseValidated &&
      [401, 403].includes(error.httpStatus ?? 0)
  );
  allowedRef.current = !denied && !authorizationError;
  useEffect(() => {
    if (!authorizationError && !denied) return;
    setDenied(true);
    setIssued(null);
    issue.reset();
    reset.reset();
    setSelected(null);
    setPersonId('');
    setPublicCode('');
    setPersonSearch('');
    setDebouncedSearch('');
    setConfirmReset(false);
    setResetReason('');
    for (const name of [
      'hr-employee-access-summary',
      'hr-employee-access-people',
      'hr-employee-access-person',
    ])
      client.removeQueries({ queryKey: [name, companyId, userId, sessionId] });
  }, [authorizationError, denied]);
  if (denied || authorizationError)
    return (
      <Panel title={m['hr.employee_access.employee_number_sign_in']()}>
        <p role="alert">
          {m['hr.employee_access.access_status_unavailable']()}
        </p>
      </Panel>
    );
  return (
    <Panel
      title={m['hr.employee_access.employee_number_sign_in']()}
      description={m[
        'hr.employee_access.employees_search_for_their_company_once_the_app_remembers_it_for_later'
      ]()}
    >
      {query.isPending ? (
        <p>{m['hr.employee_access.loading']()}</p>
      ) : query.error ? (
        <p role="alert" className="text-destructive">
          {query.error.message}
        </p>
      ) : (
        <div className="space-y-6">
          {admin ? (
            <form
              className="max-w-xl space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                configure.mutate({
                  companyId,
                  data: {
                    publicCode,
                    enabled,
                    version: query.data?.settings.version ?? 0,
                  },
                });
              }}
            >
              <label className="block space-y-2 text-sm">
                <span>{m['hr.employee_access.public_company_code']()}</span>
                <Input
                  value={publicCode}
                  onChange={(e) => setPublicCode(e.target.value.toUpperCase())}
                  placeholder="COMPANY-01"
                  maxLength={32}
                  pattern={'[A-Z0-9][A-Z0-9\\-]{2,31}'}
                  required
                  disabled={configure.isPending}
                />
              </label>
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  disabled={configure.isPending}
                  className="mt-1"
                />
                <span>
                  {m[
                    'hr.employee_access.enable_employee_sign_in_and_allow_this_company_name_and_code_to_appear'
                  ]()}
                </span>
              </label>
              <Button type="submit" disabled={configure.isPending}>
                {m['hr.employee_access.save_login_settings']()}
              </Button>
              {configure.isSuccess && (
                <p role="status" className="text-primary text-sm">
                  {m['hr.employee_access.settings_saved']()}
                </p>
              )}
              {configure.error && (
                <p role="alert" className="text-destructive text-sm">
                  {configure.error.message}
                </p>
              )}
            </form>
          ) : (
            <p className="text-muted-foreground text-sm">
              {query.data?.settings.enabled
                ? m['hr.employee_access.company_sign_in_is_enabled']()
                : m[
                    'hr.employee_access.a_company_administrator_must_enable_employee_sign_in_first'
                  ]()}
            </p>
          )}
          <div className="max-w-xl space-y-3 border-t pt-5">
            {query.data?.issueRecoveryVersion !== 1 && (
              <p role="alert">
                {m['hr.employee_access.access_status_unavailable']()}
              </p>
            )}
            {(!(issued && issuedKey) || storageProblem) && (
              <EmployeeIssueRecoveryPanel
                key={recovery.tokens[0] ?? 'empty'}
                companyId={companyId}
                sessionId={sessionId}
                recovery={recovery}
                storageProblem={storageProblem}
                disabled={issue.isPending}
                onDenied={() => setDenied(true)}
                onResolved={() => {
                  issue.reset();
                  setSelected(null);
                  setPersonId('');
                  setPersonSearch('');
                  setDebouncedSearch('');
                  setPeoplePage(1);
                  void query.refetch();
                  void client.invalidateQueries({
                    queryKey: [
                      'hr-employee-access-person',
                      companyId,
                      userId,
                      sessionId,
                    ],
                  });
                  void client.invalidateQueries({
                    queryKey: [
                      'hr-employee-access-people',
                      companyId,
                      userId,
                      sessionId,
                    ],
                  });
                }}
              />
            )}
            {(!(issued && resetKey) || resetStorageProblem) && (
              <EmployeeResetRecoveryPanel
                key={resetRecovery.tokens[0] ?? 'empty-reset'}
                companyId={companyId}
                sessionId={sessionId}
                recovery={resetRecovery}
                storageProblem={resetStorageProblem}
                disabled={reset.isPending}
                onDenied={() => setDenied(true)}
                onResolved={() => {
                  reset.reset();
                  setSelected(null);
                  setPersonId('');
                  setPersonSearch('');
                  setDebouncedSearch('');
                  setPeoplePage(1);
                  void query.refetch();
                  void client.invalidateQueries({
                    queryKey: [
                      'hr-employee-access-person',
                      companyId,
                      userId,
                      sessionId,
                    ],
                  });
                  void client.invalidateQueries({
                    queryKey: [
                      'hr-employee-access-people',
                      companyId,
                      userId,
                      sessionId,
                    ],
                  });
                }}
              />
            )}
            <h3 className="font-medium">
              {m['hr.employee_access.issue_an_employee_number']()}
            </h3>
            <PersonCombobox
              value={personId}
              onChange={(v) => {
                setPersonId(v);
                setSelected(
                  peopleQuery.data?.items.find((p) => p.id === v) ?? null
                );
                setIssued(null);
                issue.reset();
                reset.reset();
                payslipAccess.reset();
                setUnboundPolicy.reset();
              }}
              label={m['hr.employee_access.active_employee']()}
              placeholder={m[
                'hr.employee_access.search_name_or_employee_number'
              ]()}
              emptyText={m['hr.employee_access.no_active_employees_found']()}
              limitText={m[
                'hr.employee_access.refine_the_search_to_see_more'
              ]()}
              disabled={
                issue.isPending ||
                reset.isPending ||
                payslipAccess.isPending ||
                setUnboundPolicy.isPending
              }
              onSearchChange={(value) => {
                setPersonSearch(value);
                setPeoplePage(1);
              }}
              pagination={{
                page: peoplePage,
                previousText: m['common.table.previous'](),
                nextText: m['common.table.next'](),
                onPageChange: setPeoplePage,
              }}
              loadingText={
                personSearch !== debouncedSearch || peopleQuery.isFetching
                  ? m['hr.employee_access.loading']()
                  : undefined
              }
              hasMore={
                personSearch === debouncedSearch && !!peopleQuery.data?.hasMore
              }
              selectedOption={
                selected
                  ? {
                      value: selected.id,
                      label: selected.fullName,
                      description:
                        selected.personnelCode ||
                        m['hr.employee_access.employee_number_not_issued'](),
                    }
                  : undefined
              }
              options={(personSearch === debouncedSearch &&
              !peopleQuery.isFetching
                ? (peopleQuery.data?.items ?? [])
                : []
              ).map((p) => ({
                value: p.id,
                label: p.fullName,
                description:
                  p.personnelCode ||
                  m['hr.employee_access.employee_number_not_issued'](),
              }))}
            />
            {peopleQuery.error && (
              <p role="alert" className="text-destructive text-sm">
                {peopleQuery.error.message}
              </p>
            )}
            {selected && detailQuery.isFetching && (
              <p>{m['hr.employee_access.loading']()}</p>
            )}
            {selected && detailQuery.error && (
              <p role="alert" className="text-destructive text-sm">
                {detailQuery.error.message}
              </p>
            )}
            {current && (
              <p className="text-sm">
                {m['hr.employee_access.issued_employee_number']()}
                <strong className="font-mono">{current.employeeNumber}</strong>
              </p>
            )}
            {admin &&
              member &&
              member.membershipId &&
              member.membershipVersion != null &&
              member.membershipActive &&
              typeof member.selfPayslipEnabled === 'boolean' && (
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="font-medium">
                    {m['hr.employee_access.payslip_access_title']()}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {m['hr.employee_access.payslip_access_help']()}
                  </p>
                  <p>
                    {member.selfPayslipEnabled
                      ? m['hr.employee_access.payslip_access_on']()
                      : m['hr.employee_access.payslip_access_off']()}
                  </p>
                  <Button
                    variant="outline"
                    disabled={payslipAccess.isPending}
                    onClick={() =>
                      payslipAccess.mutate({
                        companyId,
                        personId,
                        membershipId: member.membershipId!,
                        version: member.membershipVersion!,
                        enabled: !member.selfPayslipEnabled,
                      })
                    }
                  >
                    {member.selfPayslipEnabled
                      ? m['hr.employee_access.payslip_access_disable']()
                      : m['hr.employee_access.payslip_access_enable']()}
                  </Button>
                  {payslipAccess.error && (
                    <p role="alert" className="text-destructive text-sm">
                      {payslipAccess.error.message}
                    </p>
                  )}
                </div>
              )}
            {admin &&
              selected &&
              detail &&
              !member &&
              unboundPolicy?.available && (
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="font-medium">
                    {m['hr.employee_access.payslip_access_title']()}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {m['hr.employee_access.payslip_unbound_help']()}
                  </p>
                  <p>
                    {unboundPolicy.enabled
                      ? m['hr.employee_access.payslip_access_on']()
                      : m['hr.employee_access.payslip_access_off']()}
                  </p>
                  <Button
                    variant="outline"
                    disabled={setUnboundPolicy.isPending || issue.isPending}
                    onClick={() =>
                      setUnboundPolicy.mutate({
                        companyId,
                        personId,
                        version: unboundPolicy!.version,
                        enabled: !unboundPolicy!.enabled,
                      })
                    }
                  >
                    {unboundPolicy.enabled
                      ? m['hr.employee_access.payslip_access_disable']()
                      : m['hr.employee_access.payslip_access_enable']()}
                  </Button>
                  {setUnboundPolicy.error && (
                    <p role="alert" className="text-destructive text-sm">
                      {setUnboundPolicy.error.message}
                    </p>
                  )}
                </div>
              )}
            <p className="text-muted-foreground text-sm leading-6">
              {m[
                'hr.employee_access.existing_personnel_codes_are_reused_a_new_code_is_generated_when_blank'
              ]()}
            </p>
            <Button
              onClick={() => {
                if (
                  !selected ||
                  issueLock.current ||
                  !resetRecovery.ready ||
                  resetRecovery.tokens.length > 0 ||
                  resetStorageProblem ||
                  !recovery.ready ||
                  recovery.tokens.length ||
                  query.data?.issueRecoveryVersion !== 1 ||
                  storageProblem
                )
                  return;
                issueLock.current = true;
                try {
                  const requestKey = crypto.randomUUID();
                  recovery.remember(requestKey);
                  issue.mutate({
                    companyId,
                    personId: selected.id,
                    version: selected.version,
                    requestKey,
                  });
                } catch {
                  issueLock.current = false;
                  setStorageProblem(true);
                }
              }}
              disabled={
                !selected ||
                !detail ||
                !!current ||
                issue.isPending ||
                reset.isPending ||
                !recovery.ready ||
                !resetRecovery.ready ||
                resetRecovery.tokens.length > 0 ||
                resetStorageProblem ||
                recovery.tokens.length > 0 ||
                storageProblem ||
                query.data?.issueRecoveryVersion !== 1 ||
                setUnboundPolicy.isPending
              }
            >
              {issue.isPending
                ? m['hr.employee_access.issuing']()
                : m['hr.employee_access.generate_issue_employee_access']()}
            </Button>
            {current &&
              (current.managedAccount ? (
                <Button
                  variant="outline"
                  className="ml-2"
                  onClick={() => {
                    reset.reset();
                    setConfirmReset(true);
                  }}
                  disabled={
                    !selected ||
                    reset.isPending ||
                    issue.isPending ||
                    recovery.tokens.length > 0 ||
                    !recovery.ready ||
                    !resetRecovery.ready ||
                    resetRecovery.tokens.length > 0 ||
                    resetStorageProblem ||
                    query.data?.resetRecoveryVersion !== 1 ||
                    storageProblem
                  }
                >
                  {m['hr.employee_access.reset_password']()}
                </Button>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {m['hr.employee_access.own_account_reset_hint']()}
                </p>
              ))}
            {issue.error && (
              <p role="alert" className="text-destructive text-sm">
                {issue.error.message}
              </p>
            )}
            {issued && (
              <div
                role="status"
                className="border-primary/30 bg-primary/5 space-y-3 rounded-xl border p-4"
              >
                <p>
                  {m['hr.employee_access.employee_number']()}：
                  <strong className="font-mono select-all">
                    {issued.employeeNumber}
                  </strong>
                </p>
                {issued.initialPassword ? (
                  <>
                    <p>
                      {m['hr.employee_access.initial_password']()}：
                      <strong className="font-mono break-all select-all">
                        {issued.initialPassword}
                      </strong>
                    </p>
                    <p className="text-sm">
                      {m[
                        'hr.employee_access.shown_once_hand_it_privately_to_this_employee_it_is_never_stored_in_th'
                      ]()}
                    </p>
                  </>
                ) : (
                  <p>
                    {m[
                      'hr.employee_access.use_the_existing_account_password'
                    ]()}
                  </p>
                )}
                <Button
                  variant="outline"
                  onClick={() => {
                    if (issuedKey) {
                      try {
                        recovery.forget(issuedKey);
                      } catch {
                        setStorageProblem(true);
                      }
                    }
                    if (resetKey) {
                      try {
                        resetRecovery.forget(resetKey);
                      } catch {
                        setResetStorageProblem(true);
                      }
                    }
                    setResetKey(null);
                    setIssuedKey(null);
                    setIssued(null);
                    setSelected(null);
                    setPersonId('');
                    setPersonSearch('');
                    setDebouncedSearch('');
                    setPeoplePage(1);
                    issue.reset();
                    reset.reset();
                    void client.invalidateQueries({
                      queryKey: [
                        'hr-employee-access-people',
                        companyId,
                        userId,
                        sessionId,
                      ],
                    });
                  }}
                >
                  {m['hr.employee_access.close_credentials']()}
                </Button>
              </div>
            )}
          </div>
          <Dialog
            open={confirmReset}
            onOpenChange={(open) => {
              if (!open && !reset.isPending) {
                setConfirmReset(false);
                setResetReason('');
              }
            }}
          >
            <DialogContent showCloseButton={false}>
              <DialogHeader>
                <DialogTitle>
                  {m['hr.employee_access.reset_password_title']()}
                </DialogTitle>
                <DialogDescription>
                  {m['hr.employee_access.reset_password_help']()}
                </DialogDescription>
              </DialogHeader>
              {current && <p className="font-mono">{current.employeeNumber}</p>}
              <label className="block space-y-2 text-sm">
                <span>{m['hr.employee_access.reset_reason']()}</span>
                <Input
                  value={resetReason}
                  onChange={(event) => setResetReason(event.target.value)}
                  maxLength={500}
                  disabled={reset.isPending}
                />
              </label>
              {reset.error && (
                <p role="alert" className="text-destructive text-sm">
                  {reset.error.message}
                </p>
              )}
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={reset.isPending}
                  onClick={() => {
                    setConfirmReset(false);
                    setResetReason('');
                  }}
                >
                  {m['hr.employee_access.cancel']()}
                </Button>
                <Button
                  variant="destructive"
                  disabled={
                    !selected ||
                    !detail ||
                    !current?.managedAccount ||
                    !resetReason.trim() ||
                    reset.isPending ||
                    issue.isPending ||
                    !recovery.ready ||
                    recovery.tokens.length > 0 ||
                    !resetRecovery.ready ||
                    resetRecovery.tokens.length > 0 ||
                    resetStorageProblem ||
                    query.data?.resetRecoveryVersion !== 1 ||
                    storageProblem
                  }
                  onClick={() => {
                    if (
                      !selected ||
                      resetLock.current ||
                      !recovery.ready ||
                      recovery.tokens.length ||
                      issue.isPending ||
                      storageProblem ||
                      !resetRecovery.ready ||
                      resetRecovery.tokens.length ||
                      resetStorageProblem ||
                      query.data?.resetRecoveryVersion !== 1
                    )
                      return;
                    resetLock.current = true;
                    try {
                      const requestKey = crypto.randomUUID();
                      resetRecovery.remember(requestKey);
                      reset.mutate({
                        companyId,
                        personId: selected.id,
                        version: selected.version,
                        reason: resetReason.trim(),
                        requestKey,
                      });
                    } catch {
                      resetLock.current = false;
                      setResetStorageProblem(true);
                      setConfirmReset(false);
                      setResetReason('');
                    }
                  }}
                >
                  {reset.isPending
                    ? m['hr.employee_access.resetting']()
                    : m['hr.employee_access.reset_password']()}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </Panel>
  );
}
