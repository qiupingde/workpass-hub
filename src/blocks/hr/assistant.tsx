import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUp,
  Check,
  ChevronRight,
  History,
  KeyRound,
  Loader2,
  MessageSquareText,
  Paperclip,
  Plus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import type {
  AgentConversation,
  AgentProposal,
  AgentReference,
  AgentStatus,
} from '@/config/hr/agent-types';
import { apiGet, apiPost, apiUpload } from '@/lib/api-client';
import { hrEnum, hrFieldLabel } from '@/lib/hr-display';
import { payrollWindowSourceHref } from '@/lib/hr-source-navigation';
import { localizeHref } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

import { AssistantContactForm } from './assistant-contact-form';
import { NotificationQr } from './notification-center';

const t = (key: string) => tDynamic('hr.assistant.' + key);
type Reply = {
  status: AgentStatus;
  conversations?: { id: string; title: string; updatedAt: number }[];
  conversation?: AgentConversation;
};
type Props = {
  companyId: string;
  companyName: string;
  userId: string;
  role: string;
  context?: { entity: string; id: string };
  onNavigate: (reference: AgentReference) => void;
  onRefresh: () => Promise<unknown>;
};

export function HrAssistant(props: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false),
    [history, setHistory] = useState(false),
    [freshChat, setFreshChat] = useState(false);
  const [conversationId, setConversationId] = useState(''),
    [text, setText] = useState(''),
    [optimistic, setOptimistic] = useState('');
  const request = useRef<{
    key: string;
    message: string;
    conversationId: string;
    version: number;
    attachmentIds: string[];
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<
    { id: string; filename: string }[]
  >([]);
  const bottom = useRef<HTMLDivElement>(null);
  const scope = ['hr-agent', props.companyId, props.userId, props.role];
  const list = useQuery({
    queryKey: [...scope, 'list'],
    queryFn: () =>
      apiGet<Reply>(
        '/api/hr/agent?companyId=' + encodeURIComponent(props.companyId)
      ),
    enabled: open,
    retry: false,
  });
  const detailKey = [...scope, conversationId];
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: () =>
      apiGet<Reply>(
        '/api/hr/agent?companyId=' +
          encodeURIComponent(props.companyId) +
          '&conversationId=' +
          encodeURIComponent(conversationId)
      ),
    enabled: open && !!conversationId,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.conversation?.status === 'running' ? 2000 : false,
  });
  const status = detail.data?.status ?? list.data?.status;
  const conversation = detail.isError ? undefined : detail.data?.conversation;
  useEffect(() => {
    if (!freshChat && !conversationId && list.data?.conversations?.length)
      setConversationId(list.data.conversations[0].id);
  }, [list.data, conversationId, freshChat]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [conversation?.messages.length, optimistic, open]);
  const post = <T,>(mode: string, data: Record<string, unknown>) =>
    apiPost<T>('/api/hr/agent', { companyId: props.companyId, mode, data });
  const send = useMutation({
    mutationFn: async (message: string) => {
      let current = conversation;
      if (!current) {
        current = await post<AgentConversation>('create', {
          title: message.slice(0, 70),
        });
        setConversationId(current.id);
        qc.setQueryData([...scope, current.id], {
          status,
          conversation: current,
        });
      }
      if (
        !request.current ||
        request.current.message !== message ||
        request.current.conversationId !== current.id ||
        JSON.stringify(request.current.attachmentIds) !==
          JSON.stringify(attachments.map((a) => a.id))
      )
        request.current = {
          attachmentIds: attachments.map((a) => a.id),
          key: crypto.randomUUID(),
          message,
          conversationId: current.id,
          version: current.version,
        };
      return post<AgentConversation>('send', {
        conversationId: current.id,
        version: request.current.version,
        requestKey: request.current.key,
        message,
        attachmentIds: attachments.map((a) => a.id),
        ...(props.context ? { context: props.context } : {}),
      });
    },
    onMutate: (message) => {
      setOptimistic(message);
      setText('');
    },
    onSuccess: (result) => {
      setAttachments([]);
      setOptimistic('');
      request.current = null;
      qc.setQueryData([...scope, result.id], { status, conversation: result });
      void qc.invalidateQueries({ queryKey: [...scope, 'list'] });
    },
    onError: (error: Error) => {
      setText(optimistic || request.current?.message || '');
      setOptimistic('');
      toast.error(error.message);
      void qc.invalidateQueries({ queryKey: scope });
    },
  });
  const execute = useMutation({
    mutationFn: (input: {
      mode: 'confirm' | 'cancel';
      proposal: AgentProposal;
    }) =>
      post<AgentProposal>(input.mode, {
        id: input.proposal.id,
        version: input.proposal.version,
      }),
    onSuccess: async (result) => {
      if (result.status === 'failed')
        toast.error(result.error || t('error.generic'));
      await qc.invalidateQueries({ queryKey: scope });
      await qc.invalidateQueries({ queryKey: ['hr-notifications'] });
      await props.onRefresh();
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      await qc.invalidateQueries({ queryKey: scope });
      await qc.invalidateQueries({ queryKey: ['hr-notifications'] });
    },
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      let current = conversation;
      if (!current) {
        current = await post<AgentConversation>('create', {
          title: file.name.slice(0, 70),
        });
        setConversationId(current.id);
        qc.setQueryData([...scope, current.id], {
          status,
          conversation: current,
        });
      }
      const form = new FormData();
      form.set('companyId', props.companyId);
      form.set('conversationId', current.id);
      form.set('file', file);
      return apiUpload<{ id: string; filename: string }>(
        '/api/hr/agent-file',
        form
      );
    },
    onSuccess: (result) => {
      setAttachments((a) => [...a, result]);
      void qc.invalidateQueries({ queryKey: [...scope, 'list'] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const busy =
    send.isPending || upload.isPending || conversation?.status === 'running';
  const navigate = (reference: AgentReference) => {
    const href = payrollWindowSourceHref(props.companyId, reference);
    if (href) window.location.assign(localizeHref(href));
    else props.onNavigate(reference);
    setOpen(false);
  };
  const newChat = () => {
    setFreshChat(true);
    setAttachments([]);
    setConversationId('');
    request.current = null;
    setOptimistic('');
    setText('');
    setHistory(false);
  };
  const submit = () => {
    const value = text.trim();
    if (value && !busy && status?.ready) send.mutate(value);
  };
  const prompts =
    props.role === 'foreman'
      ? ['promptTime', 'promptMyWorkers', 'promptNotifications']
      : props.role === 'finance'
        ? ['promptUnpaid', 'promptAdvance', 'promptNotifications']
        : ['promptExpiry', 'promptFindWorker', 'promptNotifications'];
  const proposalCard = (proposal: AgentProposal) => {
    const pending = proposal.status === 'pending';
    const expired = proposal.expiresAt < Date.now();
    const title = t('action_' + proposal.action.replaceAll('.', '_'));
    const fields = proposal.preview.fields.map((field, index) => (
      <div
        key={index}
        className="grid grid-cols-[minmax(90px,1fr)_minmax(0,2fr)] gap-3 border-b py-2 text-xs last:border-0"
      >
        <dt className="text-muted-foreground">
          {field.name
            ? proposal.action.startsWith('notification.')
              ? t('notification_field_' + field.name)
              : hrFieldLabel(field.name)
            : field.label}
        </dt>
        <dd className="min-w-0 break-words whitespace-pre-wrap">
          {field.enumValue
            ? hrEnum(field.enumValue, ['status', 'role', 'record'])
            : field.value}
        </dd>
      </div>
    ));
    return (
      <section
        key={proposal.id}
        className="bg-background my-3 overflow-hidden rounded-xl border"
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          {proposal.status === 'completed' ? (
            <Check className="text-primary size-4" />
          ) : (
            <MessageSquareText className="size-4" />
          )}
          <span className="flex-1 text-sm font-medium">{title}</span>
          <span className="text-muted-foreground text-[11px]">
            {t('proposal_' + proposal.status)}
          </span>
        </div>
        {pending ? (
          <div className="px-4 py-2">
            <dl>{fields.slice(0, 8)}</dl>
            {fields.length > 8 && (
              <details className="py-2 text-xs">
                <summary className="text-primary cursor-pointer">
                  {t('moreDetails')}
                </summary>
                <dl>{fields.slice(8)}</dl>
              </details>
            )}
            <p className="text-muted-foreground mt-3 text-xs">
              {t('confirmationHelp')}
            </p>
            {expired && (
              <p className="text-destructive mt-2 text-xs">
                {t('error.proposalExpired')}
              </p>
            )}
            <div className="my-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                className="min-h-11"
                disabled={expired || execute.isPending || busy}
                onClick={() => execute.mutate({ mode: 'confirm', proposal })}
              >
                {execute.isPending &&
                  execute.variables?.proposal.id === proposal.id && (
                    <Loader2 className="animate-spin" />
                  )}
                {t('confirm')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="min-h-11"
                disabled={execute.isPending || busy}
                onClick={() => execute.mutate({ mode: 'cancel', proposal })}
              >
                {t('cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 text-xs">
            {proposal.error && (
              <p className="text-destructive mb-2">{proposal.error}</p>
            )}
            {proposal.status === 'executing' && <p>{t('executingHelp')}</p>}
            {proposal.result?.notificationBinding &&
              proposal.result.notificationBinding.expiresAt > Date.now() &&
              /^https:\/\/wa\.me\//.test(
                proposal.result.notificationBinding.url
              ) && (
                <div className="mb-4 space-y-3">
                  <p>{t('notificationBindingNext')}</p>
                  <NotificationQr
                    value={proposal.result.notificationBinding.url}
                  />
                  <a
                    className="text-primary inline-flex min-h-11 items-center underline"
                    href={proposal.result.notificationBinding.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('notificationOpenWhatsapp')}
                  </a>
                </div>
              )}
            {proposal.result?.reference && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate(proposal.result!.reference!)}
              >
                {t(
                  proposal.result.reference.type === 'onboarding'
                    ? 'continueOnboarding'
                    : proposal.result.reference.type === 'notifications'
                      ? 'notificationCentre'
                      : 'openRecord'
                )}
                <ChevronRight />
              </Button>
            )}
          </div>
        )}
      </section>
    );
  };
  return (
    <>
      <Button
        className="fixed right-5 bottom-5 z-30 h-12 gap-2 rounded-full px-4 shadow-lg"
        onClick={() => setOpen(true)}
        aria-label={t('title')}
      >
        <MessageSquareText className="size-5" />
        <span>{t('title')}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="hr-assistant top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:right-0 sm:left-auto sm:w-[480px] sm:max-w-[480px]"
        >
          <DialogHeader className="shrink-0 border-b bg-[#213942] px-5 py-4 text-white">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <DialogTitle className="flex items-center gap-2 text-base">
                  <MessageSquareText className="size-5 text-[#9cd4c3]" />
                  {t('title')}
                </DialogTitle>
                <DialogDescription className="mt-1 max-w-full truncate text-xs text-[#b7cbd2]">
                  {props.companyName}
                </DialogDescription>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-white hover:bg-white/10 hover:text-white"
                  disabled={busy}
                  onClick={newChat}
                  aria-label={t('newChat')}
                >
                  <Plus />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-white hover:bg-white/10 hover:text-white"
                  onClick={() => setHistory(!history)}
                  aria-label={t('history')}
                >
                  <History />
                </Button>

                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-white hover:bg-white/10 hover:text-white"
                  onClick={() => setOpen(false)}
                  aria-label={t('close')}
                >
                  <X />
                </Button>
              </div>
            </div>
          </DialogHeader>
          <>
            {history && (
              <div className="bg-muted/30 max-h-52 shrink-0 overflow-auto border-b p-3">
                <p className="mb-2 px-2 text-xs font-medium">{t('history')}</p>
                {(list.data?.conversations ?? []).map((item) => (
                  <Button
                    key={item.id}
                    variant={conversationId === item.id ? 'secondary' : 'ghost'}
                    className="mb-1 w-full justify-start truncate text-left text-xs"
                    disabled={busy}
                    onClick={() => {
                      setFreshChat(false);
                      setAttachments([]);
                      setConversationId(item.id);
                      setHistory(false);
                    }}
                  >
                    {item.title}
                  </Button>
                ))}
                {!list.data?.conversations?.length && (
                  <p className="text-muted-foreground px-2 text-xs">
                    {t('noHistory')}
                  </p>
                )}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
              <p className="text-muted-foreground mb-3 text-xs">
                {t('contactPrivacy')}
              </p>
              <AssistantContactForm
                key={props.companyId + conversationId}
                companyId={props.companyId}
                busy={!!busy}
                ensureConversation={async () => {
                  if (conversation) return conversation.id;
                  const created = await post<AgentConversation>('create', {
                    title: t('contactForm'),
                  });
                  setConversationId(created.id);
                  qc.setQueryData([...scope, created.id], {
                    status,
                    conversation: created,
                  });
                  return created.id;
                }}
                onPrepared={() => qc.invalidateQueries({ queryKey: scope })}
              />
              {(list.isError || detail.isError) && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border p-3 text-sm"
                >
                  <p>{(detail.error || list.error)?.message}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      newChat();
                      void list.refetch();
                    }}
                  >
                    {t('retry')}
                  </Button>
                </div>
              )}
              {!conversation?.messages.length && !optimistic && (
                <div className="space-y-5 py-5">
                  <div className="flex size-12 items-center justify-center rounded-2xl bg-[#d9eee8] text-[#246254]">
                    <MessageSquareText className="size-6" />
                  </div>
                  <div>
                    <h3 className="text-xl font-semibold">{t('welcome')}</h3>
                    <p className="text-muted-foreground mt-2 text-sm leading-6">
                      {t('welcomeHelp')}
                    </p>
                  </div>
                  <div className="space-y-2">
                    {prompts.map((prompt) => (
                      <Button
                        key={prompt}
                        variant="outline"
                        className="h-auto w-full justify-between py-3 text-left text-xs whitespace-normal"
                        onClick={() => setText(t(prompt))}
                      >
                        {t(prompt)}
                        <ChevronRight className="size-4 shrink-0" />
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {status && !status.ready && (
                <div className="border-primary/20 bg-accent/40 my-4 rounded-xl border p-4">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <KeyRound className="size-4" />
                    {t('serviceUnavailable')}
                  </p>
                  <p className="text-muted-foreground mt-2 text-xs leading-5">
                    {t('platformServiceHelp')}
                  </p>
                </div>
              )}
              {conversation?.messages.map((message, index) => (
                <article
                  key={message.id}
                  className={
                    'mb-5 min-w-0 ' +
                    (message.role === 'user' ? 'ml-8' : 'mr-1')
                  }
                >
                  <div
                    className={
                      'rounded-xl px-4 py-3 text-sm leading-6 break-words whitespace-pre-wrap ' +
                      (message.role === 'user' ? 'bg-[#e2f2ed]' : 'bg-muted/40')
                    }
                  >
                    {message.text}
                  </div>
                  {message.toolRuns?.length ? (
                    <details className="text-muted-foreground mt-2 text-[11px]">
                      <summary className="cursor-pointer">
                        {t('toolActivity')} · {message.toolRuns.length}
                      </summary>
                      <ul className="mt-2 space-y-1">
                        {message.toolRuns.map((run, i) => (
                          <li key={i}>
                            {run.ok ? '✓ ' : '· '}
                            {[
                              'query_deadlines',
                              'query_notifications',
                              'get_notification_settings',
                              'query_notification_deliveries',
                              'query_records',
                              'get_record',
                              'open_record',
                              'describe_action',
                              'prepare_action',
                            ].includes(run.name)
                              ? t('tool_' + run.name)
                              : t('tool_unknown')}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {message.references?.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {message.references.map((reference) => (
                        <Button
                          key={reference.type + reference.id}
                          variant="outline"
                          size="sm"
                          className="h-auto max-w-full py-1.5 text-xs"
                          onClick={() => navigate(reference)}
                        >
                          <span className="truncate">
                            {reference.type === 'notifications'
                              ? reference.id === 'history'
                                ? tDynamic('hr.notifications.history')
                                : t('notificationCentre')
                              : reference.label}
                          </span>
                          <ChevronRight className="size-3" />
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </article>
              ))}
              {conversation?.proposals.length ? (
                <div role="region" aria-label={t('confirmationCards')}>
                  {conversation.proposals.slice().reverse().map(proposalCard)}
                </div>
              ) : null}
              {optimistic &&
                !(
                  conversation?.messages.at(-1)?.role === 'user' &&
                  conversation.messages.at(-1)?.text === optimistic
                ) && (
                  <div className="mb-5 ml-8 rounded-xl bg-[#e2f2ed] px-4 py-3 text-sm whitespace-pre-wrap">
                    {optimistic}
                  </div>
                )}
              {busy && (
                <p
                  className="text-muted-foreground flex items-center gap-2 py-3 text-xs"
                  aria-live="polite"
                >
                  <Loader2 className="size-4 animate-spin" />
                  {t(upload.isPending ? 'uploading' : 'thinking')}
                </p>
              )}
              {conversation?.status === 'interrupted' && (
                <p className="text-muted-foreground text-xs">
                  {t('interrupted')}
                </p>
              )}
              <div ref={bottom} />
            </div>
            <form
              className="bg-background shrink-0 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              {attachments.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-2">
                  {attachments.map((file) => (
                    <span
                      key={file.id}
                      className="flex max-w-full items-center gap-2 rounded-md border px-2 py-1 text-xs"
                    >
                      <Paperclip className="size-3 shrink-0" />
                      <span className="truncate">{file.filename}</span>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('removeAttachment')}
                        disabled={busy}
                        onClick={() =>
                          setAttachments((a) =>
                            a.filter((item) => item.id !== file.id)
                          )
                        }
                      >
                        <X />
                      </Button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-end gap-2">
                {(props.role === 'admin' ||
                  props.role === 'hr' ||
                  props.role === 'caseworker') && (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) upload.mutate(file);
                      }}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      disabled={busy || attachments.length >= 3}
                      aria-label={t('attach')}
                      title={t('attachmentHelp')}
                      onClick={() => fileInput.current?.click()}
                    >
                      <Paperclip />
                    </Button>
                  </>
                )}

                <Textarea
                  aria-label={t('message')}
                  placeholder={t('placeholder')}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  maxLength={4000}
                  className="max-h-40 min-h-12 resize-none rounded-xl text-sm"
                  disabled={busy || !status?.ready}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      (event.ctrlKey || event.metaKey)
                    ) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                />
                <Button
                  type="submit"
                  size="icon"
                  className="size-11 shrink-0 rounded-xl"
                  disabled={!text.trim() || busy || !status?.ready}
                  aria-label={t('send')}
                >
                  <ArrowUp />
                </Button>
              </div>
              <p className="text-muted-foreground mt-2 text-[10px]">
                {t('composerHelp')}
              </p>
            </form>
          </>
        </DialogContent>
      </Dialog>
    </>
  );
}
