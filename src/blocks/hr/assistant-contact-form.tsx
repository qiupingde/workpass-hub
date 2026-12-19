import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import { apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';

const t = (key: string) => tDynamic('hr.assistant.' + key);
const n = (key: string) => tDynamic('hr.notifications.' + key);

/** This form prepares a card only. Addresses never pass through a chat turn. */
export function AssistantContactForm(props: {
  companyId: string;
  busy: boolean;
  ensureConversation: () => Promise<string>;
  onPrepared: () => Promise<unknown>;
}) {
  const [channel, setChannel] = useState<'email' | 'whatsapp'>('email');
  const [address, setAddress] = useState('');
  const [consent, setConsent] = useState(false);
  const prepare = useMutation({
    mutationFn: async () =>
      apiPost('/api/hr/agent', {
        companyId: props.companyId,
        mode: 'prepare_contact',
        data: {
          conversationId: await props.ensureConversation(),
          channel,
          address,
          consent,
        },
      }),
    onSuccess: async () => {
      setAddress('');
      setConsent(false);
      await props.onPrepared();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <details
      className="mb-4 rounded-xl border p-3"
      data-testid="assistant-contact-form"
    >
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
        {t('contactForm')}
      </summary>
      <p className="text-muted-foreground mb-3 text-xs">{t('contactHelp')}</p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          prepare.mutate();
        }}
      >
        <div className="flex gap-2">
          {(['email', 'whatsapp'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              className="min-h-11"
              variant={channel === value ? 'default' : 'outline'}
              onClick={() => {
                setChannel(value);
                setAddress('');
                setConsent(false);
              }}
            >
              {value === 'email' ? n('email') : 'WhatsApp'}
            </Button>
          ))}
        </div>
        <label className="block space-y-2 text-sm">
          <span>{n(channel === 'email' ? 'email' : 'whatsapp')}</span>
          <Input
            className="min-h-11"
            autoComplete="off"
            type={channel === 'email' ? 'email' : 'tel'}
            inputMode={channel === 'email' ? 'email' : 'tel'}
            value={address}
            maxLength={254}
            required
            onChange={(event) => setAddress(event.target.value)}
          />
        </label>
        <label className="flex min-h-11 items-start gap-3 text-xs">
          <Checkbox
            checked={consent}
            onCheckedChange={(value) => setConsent(value === true)}
          />
          <span>{n('consent')}</span>
        </label>
        <Button
          type="submit"
          className="min-h-11"
          disabled={
            !address.trim() || !consent || props.busy || prepare.isPending
          }
        >
          {t('prepareContact')}
        </Button>
      </form>
    </details>
  );
}
