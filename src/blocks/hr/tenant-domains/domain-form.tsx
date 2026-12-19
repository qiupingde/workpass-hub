import { useForm } from '@tanstack/react-form';
import { Plus } from 'lucide-react';
import { z } from 'zod';

import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import { domainMessage as t } from './messages';

export function DomainForm({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (hostname: string) => Promise<unknown>;
}) {
  const form = useForm({
    defaultValues: { hostname: '' },
    validators: {
      onSubmit: z.object({
        hostname: z
          .string()
          .trim()
          .min(1, t('hostnameRequired'))
          .max(253, t('hostnameInvalid')),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await onAdd(value.hostname);
        form.reset();
      } catch {
        // The mutation exposes the server error and preserves the entered hostname.
      }
    },
  });
  return (
    <section
      className="bg-card rounded-xl border p-5"
      aria-labelledby="add-domain-title"
    >
      <h2 id="add-domain-title" className="font-semibold">
        {t('add')}
      </h2>
      <p className="text-muted-foreground mt-2 text-sm leading-6">
        {t('hostnameHelp')}
      </p>
      <form
        className="mt-4 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <form.Field name="hostname">
          {(field) => (
            <TextField
              field={field}
              label={t('hostname')}
              placeholder="people.example.com"
              autoComplete="off"
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Subscribe
          selector={(state) => [state.isSubmitting, state.canSubmit]}
        >
          {([submitting, canSubmit]) => (
            <Button type="submit" disabled={busy || submitting || !canSubmit}>
              <Plus className="size-4" />
              {t('add')}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </section>
  );
}
