import { Copy, ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { date, NotificationQr, t, Toggle } from './shared';
import type { ReadyState } from './state';

export function BindingWizard(
  ctx: Pick<
    ReadyState,
    | 'channel'
    | 'setChannel'
    | 'step'
    | 'v'
    | 'address'
    | 'ep'
    | 'setAddress'
    | 'consent'
    | 'setConsent'
    | 'waLink'
    | 'binding'
    | 'busy'
    | 'run'
    | 'startBinding'
    | 'setTab'
    | 'nextStep'
    | 'saveAddress'
    | 'props'
  >
) {
  const {
    channel,
    setChannel,
    step,
    v,
    address,
    ep,
    setAddress,
    consent,
    setConsent,
    waLink,
    binding,
    busy,
    run,
    startBinding,
    setTab,
    nextStep,
    saveAddress,
    props,
  } = ctx;
  return (
    <Dialog
      open={!!channel}
      onOpenChange={(open) => {
        if (!open) setChannel(null);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl [&_button]:min-h-11">
        <DialogHeader>
          <DialogTitle>
            {channel === 'whatsapp' ? t('bindWhatsapp') : t('bindEmail')}
          </DialogTitle>
          <DialogDescription>{t('wizardHelp')}</DialogDescription>
        </DialogHeader>
        {channel && (
          <>
            <div
              className="flex items-center gap-2"
              aria-label={t('step') + ' ' + (step + 1)}
            >
              {[0, 1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className={
                    'h-1.5 flex-1 rounded-full ' +
                    (n <= Math.min(step, 4) ? 'bg-primary' : 'bg-muted')
                  }
                />
              ))}
            </div>
            <h3 className="text-base font-medium">
              {t('step.' + Math.min(step, 4))}
            </h3>
            {step === 0 && (
              <div className="space-y-4">
                <p className="text-sm leading-6">{t('intro')}</p>
                <div className="bg-muted/30 rounded-lg border p-4 text-sm leading-6">
                  <p className="font-medium">
                    WorkPass Hub · {props.companyName}
                  </p>
                  <p>{t('example')}</p>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {t('exampleOnly')}
                  </p>
                </div>
                <p className="text-muted-foreground text-xs">
                  {t('privateHelp')}
                </p>
              </div>
            )}
            {step === 1 && (
              <div className="space-y-4">
                <p className="text-sm leading-6">
                  {v.channels[channel].ready
                    ? t('configuredHelp')
                    : t('notOpenedHelp')}
                </p>
                {v.canManage ? (
                  <>
                    <ol className="list-inside list-decimal space-y-3 text-sm leading-6">
                      {(channel === 'whatsapp'
                        ? [
                            'metaAccount',
                            'metaNumber',
                            'metaWebhook',
                            'metaTemplates',
                            'metaTest',
                          ]
                        : ['emailDomain', 'emailDns', 'emailTest']
                      ).map((x) => (
                        <li key={x}>{t('setup.' + x)}</li>
                      ))}
                    </ol>
                    <a
                      href={
                        channel === 'whatsapp'
                          ? 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started'
                          : 'https://developers.cloudflare.com/email-service/get-started/send-emails/'
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
                    >
                      {t('officialSetupGuide')}
                      <ExternalLink className="size-4" />
                    </a>
                    <div className="space-y-2 border-t pt-3">
                      {v.channels[channel].checks.map((c) => (
                        <div
                          key={c.key}
                          className="flex items-center justify-between gap-3 text-xs"
                        >
                          <span>{t('check.' + c.key)}</span>
                          <span
                            className={
                              c.ready ? 'text-primary' : 'text-muted-foreground'
                            }
                          >
                            {c.ready ? t('configured') : t('pending')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-sm">{t('contactAdmin')}</p>
                )}
                <p className="text-muted-foreground text-xs">
                  {t('progressOnly')}
                </p>
              </div>
            )}
            {step === 2 && (
              <div className="space-y-4">
                <label className="block space-y-2 text-sm">
                  {channel === 'email'
                    ? t('emailAddress')
                    : t('whatsappNumber')}
                  <Input
                    type={channel === 'email' ? 'email' : 'tel'}
                    autoComplete={channel === 'email' ? 'email' : 'tel'}
                    value={address}
                    placeholder={
                      ep?.masked ||
                      (channel === 'email' ? 'name@company.com' : '+65 …')
                    }
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </label>
                <Toggle
                  checked={consent}
                  onChange={setConsent}
                  label={t('consent')}
                />
                <p className="text-muted-foreground text-xs">
                  {t('consentHelp')}
                </p>
                {!v.channels[channel].checks.find((c) => c.key === 'encryption')
                  ?.ready && (
                  <p className="text-muted-foreground text-sm">
                    {t('notOpenedHelp')}
                  </p>
                )}
              </div>
            )}
            {step === 3 && (
              <div className="space-y-4">
                {ep?.status === 'verified' ? (
                  <p className="flex items-center gap-2 text-sm">
                    <ShieldCheck className="text-primary size-5" />
                    {t('verified')} · {ep.masked}
                  </p>
                ) : (
                  <>
                    <p className="text-sm">
                      {channel === 'whatsapp'
                        ? t('sendBindMessage')
                        : t('emailVerifyHelp')}
                    </p>
                    {waLink && channel === 'whatsapp' && (
                      <div className="space-y-3">
                        <NotificationQr value={waLink.url} />
                        <a
                          className="bg-primary text-primary-foreground inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium"
                          href={waLink.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {t('openWhatsapp')}
                          <ExternalLink className="size-4" />
                        </a>
                        <Button
                          variant="outline"
                          onClick={() =>
                            void navigator.clipboard
                              .writeText(waLink.message)
                              .then(() => toast.success(t('copied')))
                              .catch(() => toast.error(t('copyFailed')))
                          }
                        >
                          <Copy className="size-4" />
                          {t('copyMessage')}
                        </Button>
                      </div>
                    )}
                    {binding?.status === 'received' ? (
                      <div className="space-y-3">
                        <p className="text-sm">
                          {t('confirmNumberHint')} {binding.masked}
                        </p>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void run('binding.confirm', { id: binding.id })
                              .then(() => toast.success(t('verified')))
                              .catch(() => {})
                          }
                        >
                          {t('confirmNumber')}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        disabled={
                          busy || !v.channels[channel].ready || !ep?.consentAt
                        }
                        onClick={() => void startBinding().catch(() => {})}
                      >
                        {binding
                          ? t('resendVerification')
                          : channel === 'whatsapp'
                            ? t('createBindMessage')
                            : t('sendVerificationEmail')}
                      </Button>
                    )}
                    {binding && (
                      <p className="text-muted-foreground text-xs">
                        {t('waiting')} · {t('expires')}{' '}
                        {date(binding.expiresAt)}
                      </p>
                    )}
                    {!v.channels[channel].ready && (
                      <p className="text-muted-foreground text-sm">
                        {t('notOpenedHelp')}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            {step >= 4 && (
              <div className="space-y-4">
                <p className="text-sm">
                  {ep?.status === 'verified' ? t('complete') : t('savedDraft')}
                </p>
                <p className="text-muted-foreground text-xs">{t('testHelp')}</p>
                <Button
                  disabled={
                    busy ||
                    !v.channels[channel].ready ||
                    ep?.status !== 'verified'
                  }
                  onClick={() =>
                    void run('test', { channel })
                      .then(() => {
                        toast.success(t('testSubmitted'));
                        setTab('history');
                        setChannel(null);
                      })
                      .catch(() => {})
                  }
                >
                  {t('sendTest')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setChannel(null);
                    setTab('channels');
                  }}
                >
                  {t('managePreferences')}
                </Button>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setChannel(null)}
              >
                {t('later')}
              </Button>
              <div className="flex gap-2">
                {step > 0 && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void nextStep(step - 1)}
                  >
                    {t('previous')}
                  </Button>
                )}
                {step < 4 && (
                  <Button
                    disabled={
                      busy ||
                      (step === 2 &&
                        (!address ||
                          !consent ||
                          !v.channels[channel].checks.find(
                            (c) => c.key === 'encryption'
                          )?.ready))
                    }
                    onClick={() =>
                      void (
                        step === 2 ? saveAddress() : nextStep(step + 1)
                      ).catch(() => {})
                    }
                  >
                    {busy && <Loader2 className="size-4 animate-spin" />}
                    {step === 2 ? t('saveContact') : t('next')}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
