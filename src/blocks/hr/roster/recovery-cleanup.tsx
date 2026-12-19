import { useEffect } from 'react';

import { useSession } from '@/core/auth/client';

import { recoveryPrefix, recoveryUserPrefix } from './recovery';

/** Clear pending payloads after sign-out even when the roster page is closed. */
export function RosterRecoveryCleanup() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  useEffect(() => {
    if (session.isPending) return;
    // A transport failure is not proof of logout; retain an unknown write for recovery.
    if (session.error && ![401, 403].includes(session.error.status)) return;
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (
          key.startsWith(recoveryPrefix) &&
          (!userId || !key.startsWith(recoveryUserPrefix(userId)))
        )
          sessionStorage.removeItem(key);
      }
    } catch {
      /* Storage errors are surfaced before any roster write. */
    }
  }, [session.isPending, session.error, userId]);
  return null;
}
