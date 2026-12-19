import { useEffect } from 'react';

import { useSession } from '@/core/auth/client';

import { holidayRecoveryPrefix, holidayRecoveryUserPrefix } from './recovery';

export function HolidayRecoveryCleanup() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  useEffect(() => {
    if (
      session.isPending ||
      (session.error && ![401, 403].includes(session.error.status))
    )
      return;
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (
          key.startsWith(holidayRecoveryPrefix) &&
          (!userId || !key.startsWith(holidayRecoveryUserPrefix(userId)))
        )
          sessionStorage.removeItem(key);
      }
    } catch {}
  }, [session.isPending, session.error, userId]);
  return null;
}
