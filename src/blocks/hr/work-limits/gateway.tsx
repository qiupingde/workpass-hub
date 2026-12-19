import { useEffect, useRef, useState } from 'react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import type { WorkLimitOperation } from '@/config/hr/work-limits';
import {
  currentWorkLimitGeneration,
  currentWorkLimitIdentity,
  presentWorkLimitIntent,
  workLimitIntentEvent,
  workLimitScopeEvent,
  workLimitWarningEvent,
  type WorkLimitIntent,
  type WorkLimitWarnings,
} from '@/lib/hr-work-limit-intent';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { Label, Minutes, Notice, Summary, wt } from './common';
import { CompanyWorkLimits } from './company';
import {
  workLimitRecoveryPrefix,
  workLimitRecoveryUserPrefix,
} from './use-work-limits';

/** Configuration reads are safe; preview and persistent evaluation require explicit user actions. */
export function WorkLimitGateway() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const [intent, setIntent] = useState<WorkLimitIntent | null>(null);
  const [warnings, setWarnings] = useState<WorkLimitWarnings | null>(null);
  const activeIntent = useRef(intent);
  activeIntent.current = intent;
  useEffect(() => {
    const clear = () => {
      activeIntent.current = null;
      setIntent(null);
      setWarnings(null);
    };
    const receive = (event: Event) => {
      const next = (event as CustomEvent<WorkLimitIntent>).detail;
      const now = currentWorkLimitIdentity();
      if (
        !next ||
        next.userId !== userId ||
        next.generation !== now.generation ||
        next.companyId !== now.companyId ||
        activeIntent.current ||
        window.location.pathname.endsWith('/hr-work-limits')
      )
        return;
      setIntent(next);
    };
    const receiveWarnings = (event: Event) => {
      const next = (event as CustomEvent<WorkLimitWarnings>).detail;
      if (
        next?.userId === userId &&
        currentWorkLimitGeneration(next, next.companyId)
      )
        setWarnings(next);
    };
    window.addEventListener(workLimitIntentEvent, receive);
    window.addEventListener(workLimitWarningEvent, receiveWarnings);
    window.addEventListener(workLimitScopeEvent, clear);
    return () => {
      window.removeEventListener(workLimitIntentEvent, receive);
      window.removeEventListener(workLimitWarningEvent, receiveWarnings);
      window.removeEventListener(workLimitScopeEvent, clear);
    };
  }, [userId]);
  useEffect(() => {
    setIntent(null);
    setWarnings(null);
    activeIntent.current = null;
    if (
      session.isPending ||
      (session.error && ![401, 403].includes(session.error.status))
    )
      return;
    try {
      for (const key of Object.keys(sessionStorage))
        if (
          key.startsWith(workLimitRecoveryPrefix) &&
          (!userId || !key.startsWith(workLimitRecoveryUserPrefix(userId)))
        )
          sessionStorage.removeItem(key);
    } catch {}
  }, [userId, session.isPending, session.error]);
  const shownIntent = intent?.userId === userId ? intent : null;
  const shownWarnings = warnings?.userId === userId ? warnings : null;
  if (!shownIntent && !shownWarnings) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          setIntent(null);
          setWarnings(null);
          activeIntent.current = null;
        }
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            {wt(shownWarnings ? 'executedWithWarning' : 'title')}
          </DialogTitle>
          <DialogDescription>
            {wt(shownWarnings ? 'warningReceiptHelp' : 'intentHelp')}
          </DialogDescription>
        </DialogHeader>
        {shownWarnings && (
          <div className="space-y-3" role="status">
            <Notice>{wt('warningReceiptHelp')}</Notice>
            {shownWarnings.warnings.map((r, i) => (
              <article key={i} className="space-y-3 rounded-lg border p-3">
                <p className="break-all">
                  {wt('personId')}: {r.personId}
                </p>
                <p>
                  <Label group="window" value={r.window} /> ·{' '}
                  <Label group="metric" value={r.metric} /> · {r.startDate} —{' '}
                  {r.endDate}
                </p>
                <Summary
                  rows={[
                    [
                      wt('previousMinutes'),
                      <Minutes value={r.previousMinutes} />,
                    ],
                    [
                      wt('proposedMinutes'),
                      <Minutes value={r.proposedMinutes} />,
                    ],
                    [wt('maxMinutes'), <Minutes value={r.maxMinutes} />],
                    [wt('overByMinutes'), <Minutes value={r.overByMinutes} />],
                  ]}
                />
              </article>
            ))}
          </div>
        )}
        {shownIntent && (
          <CompanyWorkLimits
            key={
              shownIntent.userId +
              shownIntent.companyId +
              shownIntent.generation
            }
            ctx={shownIntent}
            operation={shownIntent.operation}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
export function WorkLimitButton({
  companyId,
  operation,
}: {
  companyId: string;
  operation: WorkLimitOperation;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => presentWorkLimitIntent(operation, companyId)}
    >
      {wt('checkLimits')}
    </Button>
  );
}
export function WorkLimitLink({
  companyId,
  timesheetId,
}: {
  companyId: string;
  timesheetId?: string;
}) {
  return (
    <Link
      className={buttonVariants({ variant: 'outline', size: 'sm' })}
      onClick={(event) => {
        if (window.location.pathname.endsWith('/hr-work-limits')) {
          event.preventDefault();
          // The workspace owns its tabs locally. A same-route precise link
          // must reload the URL selection, not retain the previous detail.
          window.location.assign(event.currentTarget.href);
        }
      }}
      href={
        '/hr-work-limits?' +
        new URLSearchParams({
          companyId,
          ...(timesheetId ? { timesheetId } : {}),
        })
      }
    >
      {wt(timesheetId ? 'usage' : 'title')}
    </Link>
  );
}
