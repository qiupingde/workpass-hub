import { useCallback, useEffect } from 'react';
import { useBlocker } from '@tanstack/react-router';

import { tDynamic } from '@/core/i18n/dynamic';

/** Keep in-memory draft edits from being silently discarded by navigation. */
export function useOnboardingNavigationGuard(dirty: boolean, busy: boolean) {
  const shouldBlockFn = useCallback(() => {
    if (busy) return true;
    return !window.confirm(tDynamic('hr.timeBatch.discardEdits'));
  }, [busy]);

  useBlocker({
    shouldBlockFn,
    disabled: !dirty && !busy,
    enableBeforeUnload: false,
  });

  useEffect(() => {
    if ((!dirty && !busy) || typeof window === 'undefined') return;
    const onNavigation = (event: Event) => {
      if (shouldBlockFn()) event.preventDefault();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('hr:workspace-draft-navigation', onNavigation);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('hr:workspace-draft-navigation', onNavigation);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty, busy, shouldBlockFn]);
}
