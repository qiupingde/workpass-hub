import { Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { BindingWizard } from './notification-center/BindingWizard';
import { ChannelsPanel } from './notification-center/ChannelsPanel';
import { HistoryPanel } from './notification-center/HistoryPanel';
import { InboxPanel } from './notification-center/InboxPanel';
import { RuleDialog } from './notification-center/RuleDialog';
import { RulesPanel } from './notification-center/RulesPanel';
import { NotificationQr, t, type Props } from './notification-center/shared';
import { useNotificationState } from './notification-center/state';

export { NotificationQr };

export function NotificationCenter(props: Props) {
  const model = useNotificationState(props);
  const {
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
  } = model;

  if (model.capability.isError)
    return (
      <div role="alert" className="space-y-4 py-8">
        <p>{model.capability.error.message}</p>
        <Button onClick={() => void model.capability.refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  if (query.isError)
    return (
      <div role="alert" className="space-y-4 py-8">
        <p>{query.error.message}</p>
        <Button onClick={() => void query.refetch()}>{t('retry')}</Button>
      </div>
    );
  if (!v || !prefs)
    return (
      <p role="status" className="flex items-center gap-2 py-10">
        <Loader2 className="size-4 animate-spin" />
        {t('loading')}
      </p>
    );
  const ready = { ...model, v, prefs };
  return (
    <div className="min-w-0 space-y-5 [&_button]:min-h-11">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground min-w-0 truncate text-sm">
          {props.companyName}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void run('refresh').catch(() => {})}
        >
          <RefreshCw className="size-4" />
          {t('refresh')}
        </Button>
      </div>
      {props.verification && (
        <div className="border-primary/30 bg-accent rounded-lg border p-4">
          <p className="mb-3 text-sm">{t('confirmEmailHint')}</p>
          <Button
            disabled={busy}
            onClick={() =>
              void run('binding.confirm', props.verification!)
                .then(() => {
                  props.onVerified();
                  toast.success(t('verified'));
                })
                .catch(() => {})
            }
          >
            {t('confirmEmail')}
          </Button>
        </div>
      )}
      <Tabs
        className="flex-col"
        value={tab}
        onValueChange={(value) => setTab(String(value))}
      >
        <TabsList
          className="h-auto w-full max-w-full flex-wrap justify-start gap-1"
          variant="line"
        >
          <TabsTrigger value="inbox">
            {t('inbox')}
            {v.unread > 0 && <span className="ml-1 text-xs">{v.unread}</span>}
          </TabsTrigger>
          <TabsTrigger value="channels">{t('channels')}</TabsTrigger>
          {v.canManage && <TabsTrigger value="rules">{t('rules')}</TabsTrigger>}
          <TabsTrigger value="history">{t('history')}</TabsTrigger>
        </TabsList>
        <InboxPanel {...ready} />
        <ChannelsPanel {...ready} />
        {v.canManage && <RulesPanel {...ready} />}
        <HistoryPanel {...ready} />
      </Tabs>
      <BindingWizard {...ready} />
      <RuleDialog {...ready} />
    </div>
  );
}
