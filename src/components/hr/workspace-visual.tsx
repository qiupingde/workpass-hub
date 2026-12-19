import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { WorkspaceModuleIcon, type WorkspaceModule } from './workspace-icons';

export type WorkspaceIllustrationKind = 'workday' | 'empty' | WorkspaceModule;

/** Standalone HR pages keep long translations inside their available width. */
export function WorkspacePage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <main
      className={cn(
        'bg-background text-foreground min-h-screen p-5 [overflow-wrap:anywhere] md:p-9',
        '[&_.flex>*]:min-w-0 [&_.grid>*]:min-w-0 [&_input]:max-w-full [&_input]:min-w-0 [&_select]:max-w-full [&_select]:min-w-0 [&_textarea]:max-w-full [&_textarea]:min-w-0',
        'max-sm:[&_[data-slot=button]]:h-auto max-sm:[&_[data-slot=button]]:min-h-8 max-sm:[&_[data-slot=button]]:max-w-full max-sm:[&_[data-slot=button]]:py-1.5 max-sm:[&_[data-slot=button]]:whitespace-normal',
        'max-sm:[&_a.inline-flex]:h-auto max-sm:[&_a.inline-flex]:min-h-8 max-sm:[&_a.inline-flex]:max-w-full max-sm:[&_a.inline-flex]:py-1.5 max-sm:[&_a.inline-flex]:whitespace-normal',
        className
      )}
    >
      {children}
    </main>
  );
}

const artwork: Record<
  WorkspaceIllustrationKind,
  { src: string; width: number; height: number }
> = {
  workday: {
    src: '/illustrations/hr/workday-hero.png',
    width: 1536,
    height: 1024,
  },
  empty: {
    src: '/illustrations/hr/workspace-empty.png',
    width: 1254,
    height: 1254,
  },
  team: { src: '/illustrations/hr/team-v16.webp', width: 512, height: 512 },
  payroll: {
    src: '/illustrations/hr/payroll-v16.webp',
    width: 512,
    height: 512,
  },
  leave: { src: '/illustrations/hr/leave-v16.webp', width: 512, height: 512 },
  attendance: {
    src: '/illustrations/hr/attendance-v16.webp',
    width: 512,
    height: 512,
  },
};

/** Decorative artwork never replaces the actual status, error or available action. */
export function WorkspaceIllustration({
  kind,
  className,
}: {
  kind: WorkspaceIllustrationKind;
  className?: string;
}) {
  return (
    <img
      src={artwork[kind].src}
      alt=""
      aria-hidden="true"
      width={artwork[kind].width}
      height={artwork[kind].height}
      decoding="async"
      loading="lazy"
      className={cn(
        'pointer-events-none object-contain select-none',
        className
      )}
    />
  );
}

/** A quiet module introduction; the actual content and status stay below it. */
export function WorkspaceHero({
  kind,
  title,
  description,
  eyebrow,
  action,
  heading = 'h1',
}: {
  kind: WorkspaceModule;
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  action?: ReactNode;
  heading?: 'h1' | 'h2';
}) {
  const Heading = heading;
  return (
    <header className="via-card dark:via-card relative isolate overflow-hidden rounded-3xl border border-[#d8ddcf] bg-gradient-to-br from-[#fcfaf4] to-[#edf3ed] p-5 shadow-[0_8px_32px_-24px_rgba(24,62,58,0.35)] sm:p-7 dark:border-[#34504a] dark:from-[#203a36] dark:to-[#1e302e]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-12 -z-10 size-64 rounded-full border border-[#bfa96e]/15 bg-[#dce8dc]/40 dark:bg-[#617d6b]/10"
      />
      <div className="grid min-w-0 items-center gap-5 sm:grid-cols-[minmax(0,1fr)_9rem] lg:grid-cols-[minmax(0,1fr)_12rem]">
        <div className="min-w-0 space-y-3 pb-1">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <WorkspaceModuleIcon kind={kind} />
              {eyebrow && (
                <p className="text-primary text-sm leading-6 font-medium">
                  {eyebrow}
                </p>
              )}
            </div>
            {action && <div className="ml-auto shrink-0">{action}</div>}
          </div>
          <Heading className="text-foreground text-2xl leading-snug font-semibold tracking-tight break-words sm:text-3xl">
            {title}
          </Heading>
          {description && (
            <p className="text-muted-foreground max-w-3xl text-sm leading-7 break-words sm:text-base">
              {description}
            </p>
          )}
        </div>
        <WorkspaceIllustration
          kind={kind}
          className="hidden size-36 justify-self-end sm:block lg:size-44"
        />
      </div>
    </header>
  );
}

export function WorkspaceEmpty({
  children,
  action,
  className,
  kind = 'empty',
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  kind?: WorkspaceIllustrationKind;
}) {
  return (
    <div
      className={cn(
        'from-card to-muted/20 flex min-h-40 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-gradient-to-b px-5 py-6 text-center',
        className
      )}
    >
      <WorkspaceIllustration kind={kind} className="size-24" />
      <div className="text-muted-foreground max-w-lg text-sm leading-6">
        {children}
      </div>
      {action}
    </div>
  );
}
