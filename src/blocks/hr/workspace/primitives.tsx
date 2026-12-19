import { type ReactNode } from 'react';

import { WorkspaceEmpty } from '@/components/hr/workspace-visual';

import { t } from './helpers';

export function Badge({ value }: { value: string }) {
  return (
    <span
      className={
        'hr-pill ' +
        ([
          'approved',
          'issued',
          'card_received',
          'active',
          'paid',
          'settled',
          'done',
          'disbursed',
          'posted',
        ].includes(value)
          ? 'hr-pill-good'
          : [
                'submitted',
                'ipa_approved',
                'reserved',
                'preparing',
                'in_progress',
              ].includes(value)
            ? 'hr-pill-warn'
            : [
                  'rejected',
                  'void',
                  'reversed',
                  'inactive',
                  'withdrawn',
                ].includes(value)
              ? 'hr-pill-bad'
              : '')
      }
    >
      {t('status.' + value)}
    </span>
  );
}

export function Panel({
  title,
  description,
  icon,
  action,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={'hr-panel ' + className}>
      {(title || action) && (
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="hr-section-title flex items-center gap-2.5">
              {icon && (
                <span
                  aria-hidden="true"
                  className="text-primary bg-primary/7 inline-flex size-8 shrink-0 items-center justify-center rounded-xl [&>svg]:size-4"
                >
                  {icon}
                </span>
              )}
              <span className="min-w-0 break-words">{title}</span>
            </h2>
            {description && (
              <p className="text-muted-foreground mt-1 text-xs leading-5">
                {description}
              </p>
            )}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ text, action }: { text: string; action?: ReactNode }) {
  return <WorkspaceEmpty action={action}>{text}</WorkspaceEmpty>;
}

export function Metric({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon: ReactNode;
}) {
  return (
    <div className="hr-panel relative flex min-w-0 items-start justify-between gap-3 overflow-hidden shadow-[0_4px_20px_-16px_rgba(24,62,58,0.3)]">
      <span
        aria-hidden="true"
        className="absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-[#b8a570]/60 to-transparent"
      />
      <div className="min-w-0">
        <p className="text-muted-foreground mb-4 text-sm leading-5 break-words">
          {label}
        </p>
        <p className="hr-metric">{value}</p>
      </div>
      <div
        aria-hidden="true"
        className="text-primary border-primary/10 bg-primary/6 shrink-0 rounded-2xl border p-2.5 [&>svg]:size-5 [&>svg]:stroke-[1.7]"
      >
        {icon}
      </div>
    </div>
  );
}
