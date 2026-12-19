import { Mail, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';

import { localeNames } from '@/config/locale';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TabsContent } from '@/components/ui/tabs';

import { t, Toggle } from './shared';
import type { ReadyState } from './state';

export function ChannelsPanel(
  ctx: Pick<
    ReadyState,
    | 'v'
    | 'openChannel'
    | 'busy'
    | 'run'
    | 'prefs'
    | 'setPreference'
    | 'savePrefs'
  >
) {
  const { v, openChannel, busy, run, prefs, setPreference, savePrefs } = ctx;
  return (
    <TabsContent value="channels" className="space-y-5 pt-3">
      <p className="text-muted-foreground text-sm">{t('channelsHelp')}</p>
      <div className="divide-y">
        {(['email', 'whatsapp'] as const).map((ch) => {
          const e = v.endpoints.find((x) => x.channel === ch);
          return (
            <div key={ch} className="flex flex-wrap items-center gap-3 py-4">
              {ch === 'email' ? (
                <Mail className="text-primary size-5" />
              ) : (
                <MessageCircle className="text-primary size-5" />
              )}
              <div className="min-w-0 flex-1 basis-32">
                <p className="font-medium">{t(ch)}</p>
                <p className="text-muted-foreground mt-1 text-xs break-all">
                  {e?.masked || t('notBound')} ·{' '}
                  {e
                    ? t('endpoint.' + e.status)
                    : v.channels[ch].ready
                      ? t('configured')
                      : t('notOpened')}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openChannel(ch)}
              >
                {e ? t('manage') : t('setup')}
              </Button>
              {e && e.status !== 'paused' && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run('endpoint.pause', { channel: ch }).catch(() => {})
                  }
                >
                  {t('pause')}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      <div className="space-y-1 border-t pt-4">
        <Toggle
          label={t('importantPreference')}
          checked={prefs.important}
          onChange={(x) => setPreference({ ...prefs, important: x })}
        />
        <Toggle
          label={t('digestPreference')}
          checked={prefs.digest}
          onChange={(x) => setPreference({ ...prefs, digest: x })}
        />
        <Toggle
          label={t('emailPreference')}
          checked={prefs.email}
          disabled={
            !v.endpoints.some(
              (x) => x.channel === 'email' && x.status === 'verified'
            )
          }
          onChange={(x) => setPreference({ ...prefs, email: x })}
        />
        <Toggle
          label={t('whatsappPreference')}
          checked={prefs.whatsapp}
          disabled={
            !v.endpoints.some(
              (x) => x.channel === 'whatsapp' && x.status === 'verified'
            )
          }
          onChange={(x) => setPreference({ ...prefs, whatsapp: x })}
        />
        <Toggle
          label={t('fallbackPreference')}
          checked={prefs.fallbackEmail}
          disabled={
            !v.endpoints.some(
              (x) => x.channel === 'email' && x.status === 'verified'
            )
          }
          onChange={(x) => setPreference({ ...prefs, fallbackEmail: x })}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-2 text-sm">
          {t('quietStart')}
          <Input
            type="time"
            value={prefs.quietStart}
            onChange={(e) =>
              setPreference({ ...prefs, quietStart: e.target.value })
            }
          />
        </label>
        <label className="space-y-2 text-sm">
          {t('quietEnd')}
          <Input
            type="time"
            value={prefs.quietEnd}
            onChange={(e) =>
              setPreference({ ...prefs, quietEnd: e.target.value })
            }
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-2 text-sm">{t('language')}</span>
        {(['zh', 'en'] as const).map((lang) => (
          <Button
            key={lang}
            size="sm"
            variant={prefs.language === lang ? 'default' : 'outline'}
            onClick={() => setPreference({ ...prefs, language: lang })}
          >
            {localeNames[lang]}
          </Button>
        ))}
      </div>
      <Button
        disabled={busy}
        onClick={() =>
          void savePrefs(prefs)
            .then(() => toast.success(t('saved')))
            .catch(() => {})
        }
      >
        {t('savePreferences')}
      </Button>
      <p className="text-muted-foreground text-xs">{t('mode.' + v.mode)}</p>
    </TabsContent>
  );
}
