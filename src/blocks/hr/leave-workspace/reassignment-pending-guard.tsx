import { useEffect } from 'react';
import { useBlocker } from '@tanstack/react-router';

/** Keep an unresolved in-memory request alive during ordinary app navigation. */
export function ReassignmentPendingGuard() {
  useBlocker({ shouldBlockFn: () => true, enableBeforeUnload: false });
  useEffect(() => {
    const block = (event: Event) => event.preventDefault();
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('hr:workspace-draft-navigation', block);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('hr:workspace-draft-navigation', block);
      window.removeEventListener('beforeunload', unload);
    };
  }, []);
  return null;
}
