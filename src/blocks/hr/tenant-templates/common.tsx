import type { ReactNode } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

export const tt = (key: string) => tDynamic('hr.tenant_templates.' + key);
export const hr = (key: string) => tDynamic('hr.' + key);
export const permissionLabel = (permission: string) =>
  tt('permission.' + permission);
export const panelClass =
  'rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6';
export const selectClass =
  'border-input bg-background text-foreground w-full min-w-0 rounded-lg border px-3 py-2 text-sm shadow-xs focus-visible:outline-ring';

export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="border-destructive/30 bg-destructive/5 text-destructive flex items-start gap-2 rounded-xl border p-3 text-sm break-words"
    >
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        {error instanceof ApiError ? error.message : tt('request_failed')}
      </span>
    </div>
  );
}

export function Busy() {
  return (
    <p
      role="status"
      className="text-muted-foreground flex items-center gap-2 text-sm"
    >
      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
      {hr('loading')}
    </p>
  );
}

export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className={panelClass}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && (
        <p className="text-muted-foreground mt-2 text-sm leading-6">
          {description}
        </p>
      )}
      <div className="mt-5 space-y-4">{children}</div>
    </section>
  );
}

export function ConflictNotice({
  onReload,
  pending = false,
}: {
  onReload: () => void;
  pending?: boolean;
}) {
  return (
    <div className="border-border bg-muted space-y-3 rounded-xl border p-3 text-sm">
      <p role="alert">{tt('changed')}</p>
      <Button
        type="button"
        variant="outline"
        onClick={onReload}
        disabled={pending}
      >
        {tt('reload_draft')}
      </Button>
    </div>
  );
}
