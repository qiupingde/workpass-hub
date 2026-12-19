import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import type { HrPayroll } from '@/config/db/hr-operations-schema';
import { type HrDocument } from '@/config/hr/types';
import { apiGet, apiPost } from '@/lib/api-client';
import { type PersonOption } from '@/components/hr/person-combobox';
import { type FormField, type FormSpec } from '@/components/hr/record-form';

import { useHrShellBridge } from '../hr-shell-context';
import { parseHrHomeSelection } from '../hr-shell-routing';
import { type ReviewedPassport } from '../passport-import';
import { useWorkLimitScope } from '../work-limits/use-work-limits';
import { companyPreference } from './company-preference';
import { allowWorkspaceDraftNavigation } from './draft-navigation';
import { t, today } from './helpers';
import { workspaceIdentityState, workspaceWriteTarget } from './identity';
import {
  FinanceTab,
  PersonTab,
  Source,
  Tab,
  TeamTab,
  Workspace,
} from './types';

export function useWorkspaceState() {
  const shell = useHrShellBridge();
  const session = useSession();
  const qc = useQueryClient();
  const [companyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const selectedCompanyRef = useRef(companyId);
  const [notificationReturnPath, setNotificationReturnPath] = useState('/hr');
  useEffect(() => {
    const url = new URL(window.location.href);
    if (
      url.searchParams.has('companyId') ||
      url.searchParams.has('notifications') ||
      url.searchParams.has('notificationBinding')
    )
      setNotificationReturnPath(url.pathname + url.search);
  }, []);
  useEffect(() => {
    if (session.data?.user.id) {
      const selected =
        new URLSearchParams(window.location.search).get('companyId') ||
        companyPreference.read(session.data.user.id) ||
        '';
      selectedCompanyRef.current = selected;
      setCompanyId(selected);
    }
  }, [session.data?.user.id]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [notificationTab, setNotificationTab] = useState('inbox');
  const [notificationInitialChannel, setNotificationInitialChannel] = useState<
    'email' | 'whatsapp'
  >();
  const [notificationVerification, setNotificationVerification] = useState<{
    id: string;
    token: string;
    companyId: string;
  }>();
  useEffect(() => {
    if (!session.data?.user) return;
    const url = new URL(window.location.href);
    if (
      !url.searchParams.has('notifications') &&
      !url.searchParams.has('notificationBinding')
    )
      return;
    const targetCompany = url.searchParams.get('companyId');
    if (targetCompany) {
      selectedCompanyRef.current = targetCompany;
      setCompanyId(targetCompany);
    }
    const id = url.searchParams.get('notificationBinding'),
      token = url.searchParams.get('notificationToken');
    if (id && token)
      setNotificationVerification({
        id,
        token,
        companyId: targetCompany || '',
      });
    setNotificationOpen(true);
    for (const name of [
      'notificationBinding',
      'notificationToken',
      'notifications',
    ])
      url.searchParams.delete(name);
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [session.data?.user.id]);
  const [initialNavigation] = useState(() =>
    parseHrHomeSelection(
      typeof window === 'undefined' ? '' : window.location.search
    )
  );
  const [tab, setTab] = useState<Tab>(initialNavigation.tab);
  const [teamTab, setTeamTab] = useState<TeamTab>(initialNavigation.teamTab);
  const [teamOpen, setTeamOpen] = useState(initialNavigation.tab === 'team');
  const [financeTab, setFinanceTab] = useState<FinanceTab>(
    initialNavigation.financeTab
  );
  const [financeOpen, setFinanceOpen] = useState(
    initialNavigation.tab === 'finance'
  );
  const [financeStatus, setFinanceStatus] = useState('all');
  const [financeMonth, setFinanceMonth] = useState('');
  const [personId, setPersonId] = useState('');
  const [profileNoticeId, setProfileNoticeId] = useState<string | null>(null);
  useEffect(() => {
    setProfileNoticeId(null);
  }, [session.data?.user.id]);
  const [rosterDate, setRosterDate] = useState(today);
  const [personTab, setPersonTab] = useState<PersonTab>('timeline');
  const [passportImport, setPassportImport] = useState(false);
  const [onboarding, setOnboarding] = useState<{
    draftId?: string;
    origin?: 'ipa' | 'passport';
    passport?: ReviewedPassport;
  } | null>(null);
  const [tagEdit, setTagEdit] = useState(false);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [form, setForm] = useState<FormSpec | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [upload, setUpload] = useState<'document' | 'ipa' | null>(null);
  const [documentVersion, setDocumentVersion] = useState<HrDocument | null>(
    null
  );
  const [voucher, setVoucher] = useState<{
    type: string;
    id: string;
    personId: string;
  } | null>(null);
  const [payrollEdit, setPayrollEdit] = useState<HrPayroll | 'new' | null>(
    null
  );
  const dataSection =
    source &&
    ['advance', 'payroll', 'allocation', 'payment'].includes(source.type)
      ? 'finance'
      : source && ['timesheet', 'time'].includes(source.type)
        ? 'time'
        : personId
          ? ['time', 'finance', 'audit', 'timeline'].includes(personTab)
            ? personTab
            : 'base'
          : ['overview', 'time', 'finance', 'audit'].includes(tab)
            ? tab
            : 'base';
  const workspacePersonId =
    source &&
    [
      'advance',
      'payroll',
      'allocation',
      'payment',
      'timesheet',
      'time',
    ].includes(source.type)
      ? ''
      : personId;
  const workspace = useQuery({
    queryKey: [
      'hr-workspace',
      'windows_v2',
      'adjustments_v3',
      session.data?.user.id,
      session.data?.session.id,
      companyId,
      dataSection,
      workspacePersonId,
      rosterDate,
    ],
    queryFn: ({ signal }) =>
      apiGet<Workspace>(
        '/api/hr/workspace' +
          '?section=' +
          dataSection +
          '&payrollRepresentation=windows_v2' +
          '&settlementRepresentation=adjustments_v3' +
          '&advanceCashRepresentation=verified_v1' +
          '&rosterDate=' +
          encodeURIComponent(rosterDate) +
          (companyId ? '&companyId=' + encodeURIComponent(companyId) : '') +
          (workspacePersonId
            ? '&personId=' + encodeURIComponent(workspacePersonId)
            : ''),
        { signal }
      ),
    enabled: !session.isPending && !session.error && !!session.data?.user,
    staleTime: 0,
    retry: false,
  });
  const selectionKey = JSON.stringify([
    session.data?.user.id,
    session.data?.session.id,
    companyId,
    shell?.requestedCompanyId,
    shell?.urlCompanyId,
  ]);
  const verifiedSelection = useRef('');
  const previousSelection = useRef(selectionKey);
  if (previousSelection.current !== selectionKey) {
    previousSelection.current = selectionKey;
    verifiedSelection.current = '';
  }
  const identityInput = {
    sessionPending: session.isPending,
    sessionError: session.error,
    userId: session.data?.user.id ?? '',
    sessionId: session.data?.session.id ?? '',
    requestedCompanyId: shell ? shell.requestedCompanyId : companyId,
    urlCompanyId: shell?.urlCompanyId ?? null,
    localCompanyId: companyId,
    querySuccess: workspace.isSuccess,
    queryError: workspace.isError,
    queryFetching: workspace.isFetching,
    placeholder: workspace.isPlaceholderData,
    workspace: workspace.data,
  };
  const preliminary = workspaceIdentityState({
    ...identityInput,
    freshForSelection: true,
  });
  if (
    !workspace.isFetching &&
    (preliminary === 'ready' || preliminary === 'empty')
  )
    verifiedSelection.current = selectionKey;
  const workspaceAccess = workspaceIdentityState({
    ...identityInput,
    freshForSelection: verifiedSelection.current === selectionKey,
  });
  const w =
    workspaceAccess === 'ready' || workspaceAccess === 'empty'
      ? workspace.data
      : undefined;
  // A cached page is usable only for the current authenticated membership and
  // its effective permissions. A failed authority refresh supplies no scope.
  const listAccessScope =
    !session.isPending &&
    !session.error &&
    session.data?.user &&
    workspace.isSuccess &&
    w?.company &&
    w.membership?.active &&
    w.membership.userId === session.data.user.id &&
    w.membership.companyId === w.company.id &&
    (!companyId || companyId === w.company.id)
      ? JSON.stringify([
          session.data.user.id,
          session.data.session.id,
          w.company.id,
          w.membership.id,
          w.membership.version,
          w.membership.role,
          w.membership.personId,
          [...w.permissions].sort(),
          w.membership.role === 'foreman' ? rosterDate : null,
        ])
      : undefined;
  useWorkLimitScope(
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id,
    companyId || w?.company?.id || ''
  );
  useEffect(() => {
    if (workspaceAccess === 'ready' && w?.company?.id && session.data?.user.id)
      companyPreference.write(session.data.user.id, w.company.id);
  }, [workspaceAccess, w?.company?.id, session.data?.user.id]);
  const mutation = useMutation({
    mutationFn: (v: { action: string; data: Record<string, unknown> }) => {
      const target = workspaceWriteTarget({
        access: workspaceAccess,
        verifiedCompanyId: w?.company?.id,
        latestSelection: selectedCompanyRef.current,
        action: v.action,
      });
      if (target === null) throw new Error(t('loadError'));
      return apiPost<Record<string, unknown>>('/api/hr/command', {
        companyId: target,
        ...v,
      });
    },
    onSuccess: async (_result, variables) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['hr-workspace'] }),
        qc.invalidateQueries({ queryKey: ['hr-conflicts'] }),
        qc.invalidateQueries({ queryKey: ['hr-conflict-detail'] }),
      ]);
      if (
        variables.action.startsWith('payroll.') ||
        variables.action.startsWith('payment.')
      ) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['hr-bank-exports'] }),
          qc.invalidateQueries({ queryKey: ['hr-open-split-plans'] }),
          qc.invalidateQueries({ queryKey: ['hr-split-plans'] }),
        ]);
      }
      toast.success(t('saved'));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const run = async (action: string, data: Record<string, unknown>) =>
    mutation.mutateAsync({ action, data });
  const can = (permission: string) =>
    w?.permissions.includes(permission) ?? false;
  const people = w?.people ?? [];
  const applications = w?.applications ?? [];
  const activePerson = people.find((p) => p.id === personId);
  const peopleById = useMemo(
    () => new Map(people.map((p) => [p.id, p])),
    [people]
  );
  const tagsByPerson = useMemo(() => {
    const result = new Map<string, Set<string>>();
    for (const link of w?.personTags ?? []) {
      const tags = result.get(link.personId) ?? new Set<string>();
      tags.add(link.tagId);
      result.set(link.personId, tags);
    }
    return result;
  }, [w?.personTags]);
  const personOptions: PersonOption[] = useMemo(
    () =>
      people.map((p) => ({
        value: p.id,
        label: p.fullName,
        description: [p.personnelCode, p.passportNumber, p.fin]
          .filter(Boolean)
          .join(' · '),
        searchText: [p.personnelCode, p.passportNumber, p.fin]
          .filter(Boolean)
          .join(' '),
        tags: (w?.tags ?? [])
          .filter((tag) => tagsByPerson.get(p.id)?.has(tag.id))
          .map((tag) => tag.name),
      })),
    [people, w?.tags, tagsByPerson]
  );
  const siteOptions = (w?.sites ?? []).map((s) => ({
    value: s.id,
    label: s.name,
  }));
  const memberOptions = (w?.members ?? [])
    .filter((m) => m.active)
    .map((m) => ({ value: m.userId, label: m.name || m.email || m.userId }));
  const personTags = (id: string) =>
    (w?.tags ?? []).filter((tag) => tagsByPerson.get(id)?.has(tag.id));
  const personName = (id: string) =>
    peopleById.get(id)?.fullName ?? t('unavailable');
  const memberName = (id: string | null) =>
    w?.members.find((m) => m.userId === id)?.name ||
    w?.members.find((m) => m.userId === id)?.email ||
    (id === session.data?.user.id ? session.data.user.name : t('unavailable'));
  const siteName = (id: string) =>
    w?.sites.find((s) => s.id === id)?.name ?? t('unavailable');
  const applicationOptions = (pid?: string) =>
    applications
      .filter((a) => !pid || a.personId === pid)
      .map((a) => ({
        value: a.id,
        label: (a.reference || a.employerName) + ' · ' + t('status.' + a.type),
      }));
  const pf = (pid = personId): FormField => ({
    name: 'personId',
    label: t('field.personId'),
    value: pid,
    options: personOptions,
    searchPlaceholder: t('personSearch'),
    searchEmpty: t('personSearchEmpty'),
    searchLimit: t('personSearchLimit'),
    required: true,
  });
  const memberField = (
    value: string | null = '',
    name = 'assigneeUserId'
  ): FormField => ({
    name,
    label: t('field.' + name),
    value: value ?? '',
    options: (w?.members ?? [])
      .filter(
        (m) =>
          m.active &&
          (name === 'foremanUserId'
            ? ['admin', 'hr', 'foreman']
            : ['admin', 'hr', 'caseworker']
          ).includes(m.role)
      )
      .map((m) => ({ value: m.userId, label: m.name || m.email || m.userId })),
  });
  const appField = (pid = personId, value: string | null = ''): FormField => ({
    name: 'applicationId',
    label: t('field.applicationId'),
    value: value ?? '',
    options: applicationOptions(pid),
  });
  const showPerson = (id: string, nextTab: PersonTab = 'timeline') => {
    setPersonId(id);
    setPersonTab(
      nextTab === 'timeline' && !can('timeline.read') ? 'time' : nextTab
    );
    setTab('people');
    setSearch('');
    setTagFilter([]);
    setSource(null);
  };
  const goto = (next: Tab) => {
    setTab(next);
    if (next !== 'people') setProfileNoticeId(null);
    setPersonId('');
    setSearch('');
    setMobileNav(false);
  };
  const publishCompany = shell?.publishCompany;
  const publishHome = shell?.publishHome;
  const resetTenantState = () => {
    setPersonId('');
    setProfileNoticeId(null);
    setSource(null);
    setOnboarding(null);
    setForm(null);
    setNotificationOpen(false);
    setNotificationVerification(undefined);
    setPassportImport(false);
    setTagEdit(false);
    setUpload(null);
    setVoucher(null);
    setDocumentVersion(null);
    setPayrollEdit(null);
    setSearch('');
  };
  useEffect(() => {
    const selected =
      companyId || (workspaceAccess === 'ready' ? w?.company?.id : undefined);
    const requested = shell?.requestedCompanyId,
      url = shell?.urlCompanyId;
    if (
      selected &&
      (!requested || requested === selected) &&
      (!url || url === selected)
    )
      publishCompany?.(selected);
  }, [
    publishCompany,
    companyId,
    w?.company?.id,
    workspaceAccess,
    shell?.requestedCompanyId,
    shell?.urlCompanyId,
  ]);
  useEffect(() => {
    const requested = shell?.requestedCompanyId,
      url = shell?.urlCompanyId;
    if (requested && url && requested !== url) return;
    const target = url || requested;
    if (target && target !== companyId) {
      selectedCompanyRef.current = target;
      resetTenantState();
      setCompanyId(target);
    }
  }, [shell?.requestedCompanyId, shell?.urlCompanyId, companyId]);
  // Publish the selected tenant immediately; old responses must not restore its menu.
  const selectCompany = (id: string) => {
    if (id === companyId) return false;
    if (!allowWorkspaceDraftNavigation()) return false;
    // replaceState is observed by the shared shell synchronously. Clear the
    // previous preference first, or that observer can select the stale tenant
    // again before recovery has finished.
    if (!id && session.data?.user.id)
      companyPreference.clear(session.data.user.id);
    selectedCompanyRef.current = id;
    publishCompany?.(id);
    setCompanyId(id);
    resetTenantState();
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('companyId', id);
    else url.searchParams.delete('companyId');
    for (const key of [
      'notifications',
      'notificationBinding',
      'notificationToken',
    ])
      url.searchParams.delete(key);
    window.history.replaceState(window.history.state, '', url);
    return true;
  };
  const recoverCompany = () => {
    if (companyId && !selectCompany('')) return;
    if (session.data?.user.id) {
      companyPreference.clear(session.data.user.id);
    }
  };
  useEffect(() => {
    publishHome?.({ tab, teamTab, financeTab }, (next) => {
      if (!allowWorkspaceDraftNavigation()) return;
      setTab(next.tab);
      setTeamTab(next.teamTab);
      setFinanceTab(next.financeTab);
      setTeamOpen(next.tab === 'team');
      setFinanceOpen(next.tab === 'finance');
      setPersonId('');
      setSearch('');
      setSource(null);
      setMobileNav(false);
    });
  }, [publishHome, tab, teamTab, financeTab]);
  return {
    profileNoticeId,
    setProfileNoticeId,
    session,
    qc,
    companyId,
    setCompanyId: selectCompany,
    recoverCompany,
    rosterDate,
    setRosterDate,
    listAccessScope,
    workspaceAccess,
    notificationReturnPath,
    setNotificationReturnPath,
    notificationOpen,
    setNotificationOpen,
    notificationTab,
    setNotificationTab,
    notificationInitialChannel,
    setNotificationInitialChannel,
    notificationVerification,
    setNotificationVerification,
    tab,
    setTab,
    teamTab,
    setTeamTab,
    teamOpen,
    setTeamOpen,
    financeTab,
    setFinanceTab,
    financeOpen,
    setFinanceOpen,
    financeStatus,
    setFinanceStatus,
    financeMonth,
    setFinanceMonth,
    personId,
    setPersonId,
    personTab,
    setPersonTab,
    passportImport,
    setPassportImport,
    onboarding,
    setOnboarding,
    tagEdit,
    setTagEdit,
    tagFilter,
    setTagFilter,
    search,
    setSearch,
    mobileNav,
    setMobileNav,
    form,
    setForm,
    source,
    setSource,
    upload,
    setUpload,
    documentVersion,
    setDocumentVersion,
    voucher,
    setVoucher,
    payrollEdit,
    setPayrollEdit,
    dataSection,
    workspacePersonId,
    workspace,
    w,
    mutation,
    run,
    can,
    people,
    applications,
    activePerson,
    peopleById,
    tagsByPerson,
    personOptions,
    siteOptions,
    memberOptions,
    personTags,
    personName,
    memberName,
    siteName,
    applicationOptions,
    pf,
    memberField,
    appField,
    showPerson,
    goto,
  };
}
export type WorkspaceState = ReturnType<typeof useWorkspaceState>;
