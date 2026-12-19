import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  type NotificationChannel,
  type NotificationKind,
  type NotificationPreference,
  type NotificationRuleData,
  type NotificationSource,
  type NotificationView,
} from '@/config/hr/notification-types';
import { apiGet, apiPost } from '@/lib/api-client';
import { payrollWindowSourceHref } from '@/lib/hr-source-navigation';
import { localizeHref } from '@/paraglide/runtime.js';

import { unsupportedLeaveText } from '../leave-workspace/unsupported-format';
import { useLeaveCapabilities } from '../leave-workspace/use-leave-management';
import { notificationFormatCompatible } from './format';
import { t, type Props } from './shared';

export function useNotificationState(props: Props) {
  const qc = useQueryClient();
  const sourceIdentity = useRef(''),
    sourceGeneration = useRef(0),
    sourceAlive = useRef(true);
  const currentIdentity =
    props.userId + ':' + props.companyId + ':' + props.sessionId;
  if (sourceIdentity.current !== currentIdentity) {
    sourceIdentity.current = currentIdentity;
    sourceGeneration.current++;
  }
  useEffect(() => {
    sourceAlive.current = true;
    return () => {
      sourceAlive.current = false;
    };
  }, []);
  const [tab, setTab] = useState(props.initialTab || 'inbox'),
    [filter, setFilter] = useState('all'),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(1),
    [channel, setChannel] = useState<NotificationChannel | null>(null),
    [step, setStep] = useState(0),
    [address, setAddress] = useState(''),
    [consent, setConsent] = useState(false),
    [waLink, setWaLink] = useState<{ url: string; message: string } | null>(
      null
    ),
    [recipientSearch, setRecipientSearch] = useState(''),
    [editingRule, setEditingRule] = useState<{
      kind: NotificationKind;
      version: number;
      data: NotificationRuleData;
    } | null>(null),
    [preference, setPreference] = useState<NotificationPreference | null>(null);
  const capability = useLeaveCapabilities(
    props.companyId,
    props.userId,
    props.sessionId
  );
  const rosterV2 =
    capability.data?.selectedFormat === 'roster-v2' &&
    capability.data.roster.read;
  const headers = {
    'X-WorkPass-Profile-Notices': 'v1',
    'X-WorkPass-Leave-Reassignment': 'v1',
    ...(rosterV2 ? { 'X-WorkPass-Leave-Format': 'roster-v2' } : {}),
  };
  const cacheKey = [
    'hr-notifications',
    props.userId,
    props.companyId,
    props.sessionId,
    rosterV2 ? 'roster-v2' : 'fixed-v1',
  ];
  const query = useQuery({
    queryKey: [...cacheKey, filter, search, page],
    queryFn: async () => {
      const result = await apiGet<NotificationView>(
        '/api/hr/notifications?' +
          new URLSearchParams({
            companyId: props.companyId,
            filter,
            search,
            page: String(page),
          }),
        { headers }
      );
      if (!notificationFormatCompatible(result, rosterV2))
        throw new Error(unsupportedLeaveText());
      return result;
    },
    enabled: !!capability.data,
    refetchInterval: channel && step === 3 ? 5000 : 60_000,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const mutation = useMutation({
    mutationFn: ({
      action,
      data,
    }: {
      action: string;
      data: Record<string, unknown>;
    }) =>
      apiPost<Record<string, unknown>>(
        '/api/hr/notifications',
        {
          companyId: props.companyId,
          action,
          data,
        },
        { headers }
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cacheKey });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const run = async (action: string, data: Record<string, unknown> = {}) => {
    if (!capability.data) throw new Error(unsupportedLeaveText());
    setBusy(true);
    try {
      return await mutation.mutateAsync({ action, data });
    } finally {
      setBusy(false);
    }
  };
  const once = useRef(false);
  useEffect(() => {
    if (capability.data && !once.current) {
      once.current = true;
      void run('refresh').catch(() => {});
    }
  }, [capability.data]);
  const v = query.data;
  useEffect(() => {
    if (v) setPreference(v.preference);
  }, [
    v?.preferenceVersion,
    JSON.stringify(v?.endpoints.map((x) => [x.channel, x.status, x.consentAt])),
  ]);
  const enteredBinding = useRef(false);
  useEffect(() => {
    if (v && props.initialChannel && !enteredBinding.current) {
      enteredBinding.current = true;
      setChannel(props.initialChannel);
      setStep(3);
    }
  }, [v, props.initialChannel]);
  const prefs = preference || v?.preference;
  const savePrefs = async (next: NotificationPreference) => {
    await run('preferences', {
      version: v?.preferenceVersion || 0,
      data: next,
    });
    setPreference(next);
  };
  const nextStep = async (value: number) => {
    setStep(value);
    if (v && prefs && channel) {
      try {
        await savePrefs({
          ...prefs,
          setup: { ...prefs.setup, [channel]: value },
        });
      } catch {}
    }
  };
  const openChannel = (value: NotificationChannel) => {
    setChannel(value);
    setStep(v?.preference.setup[value] || 0);
    setAddress('');
    setConsent(false);
    setWaLink(null);
  };
  const ep = v?.endpoints.find((x) => x.channel === channel),
    binding = v?.bindings.find((x) => x.channel === channel);
  const saveAddress = async () => {
    if (!channel) return;
    await run('endpoint.save', { channel, address, consent });
    await nextStep(3);
  };
  const startBinding = async () => {
    if (!channel) return;
    const result = await run('binding.start', { channel });
    if (channel === 'whatsapp' && typeof result.url === 'string')
      setWaLink({ url: result.url, message: String(result.message) });
    else toast.success(t('verificationEmailSent'));
  };
  const openSource = async (id: string) => {
    const identity = sourceIdentity.current;
    const generation = sourceGeneration.current;
    const current = () =>
      sourceAlive.current &&
      sourceIdentity.current === identity &&
      sourceGeneration.current === generation;
    try {
      const source = await apiGet<NotificationSource>(
        '/api/hr/notifications?' +
          new URLSearchParams({ companyId: props.companyId, source: id }),
        { headers }
      );
      if (!current()) return;
      await run('read', { id });
      if (!current()) return;
      if (source.type === 'leave_revocation') {
        const params = new URLSearchParams({
          companyId: props.companyId,
          revocationId: source.id,
        });
        window.location.assign(
          localizeHref('/hr-leave-entitlements?' + params)
        );
        return;
      }
      if (
        source.type === 'leave_review' ||
        source.type === 'leave_mine' ||
        source.type === 'leave_reassignment' ||
        source.type === 'leave_reassignment_owner'
      ) {
        const params = new URLSearchParams({
          companyId: props.companyId,
          scope:
            source.type === 'leave_review' ||
            source.type === 'leave_reassignment'
              ? 'review'
              : 'mine',
          requestId: source.id,
        });
        window.location.assign(localizeHref('/hr-leave?' + params));
        return;
      }
      const href = payrollWindowSourceHref(props.companyId, source);
      if (href) window.location.assign(localizeHref(href));
      else props.onSource(source);
    } catch (error) {
      if (current()) toast.error((error as Error).message);
    }
  };
  return {
    capability,
    props,
    qc,
    tab,
    setTab,
    filter,
    setFilter,
    search,
    setSearch,
    page,
    setPage,
    channel,
    setChannel,
    step,
    setStep,
    address,
    setAddress,
    consent,
    setConsent,
    waLink,
    setWaLink,
    recipientSearch,
    setRecipientSearch,
    editingRule,
    setEditingRule,
    preference,
    setPreference,
    cacheKey,
    query,
    busy,
    setBusy,
    mutation,
    run,
    once,
    v,
    enteredBinding,
    prefs,
    savePrefs,
    nextStep,
    openChannel,
    ep,
    binding,
    saveAddress,
    startBinding,
    openSource,
  };
}
export type NotificationState = ReturnType<typeof useNotificationState>;
export type ReadyState = NotificationState & {
  v: NonNullable<NotificationState['v']>;
  prefs: NonNullable<NotificationState['prefs']>;
};
