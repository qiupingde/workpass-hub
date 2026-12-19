import type { ReactNode } from 'react';
import { AlertCircle, Plus } from 'lucide-react';

import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import {
  WorkspaceEmpty,
  type WorkspaceIllustrationKind,
} from '@/components/hr/workspace-visual';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';

export const lt = (key: string) => t('leaveManagement.' + key);
export const selectClass =
  'bg-background w-full min-w-0 rounded-md border px-3 py-2 text-sm disabled:opacity-60';
export const panelClass = 'bg-card space-y-5 rounded-xl border p-5';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-2 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && (
        <span className="text-muted-foreground text-xs leading-5">{hint}</span>
      )}
    </label>
  );
}

export function ErrorNotice({ error }: { error?: Error | string | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="text-destructive flex items-start gap-2 rounded-lg border p-3 text-sm"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {typeof error === 'string' ? error : error.message}
      </span>
    </p>
  );
}

export function Empty({
  children,
  kind,
}: {
  children: ReactNode;
  kind?: WorkspaceIllustrationKind;
}) {
  return <WorkspaceEmpty kind={kind}>{children}</WorkspaceEmpty>;
}

export function AddButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={onClick}
      disabled={disabled}
    >
      <Plus className="size-4" />
      {children}
    </Button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start gap-3 text-sm leading-6">
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
      />
      <span>{label}</span>
    </label>
  );
}

export function Minutes({ value }: { value: number }) {
  return (
    <span className="tabular-nums">
      {displayNumber(value, intlLocale(getLocale()))} {lt('minutes')} ·{' '}
      {displayNumber(value / 60, intlLocale(getLocale()), {
        maximumFractionDigits: 2,
      })}{' '}
      {lt('hours')}
    </span>
  );
}
