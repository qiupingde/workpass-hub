import { useEffect } from 'react';

import { useSession } from '@/core/auth/client';

import { payrollRecoveryPrefix, payrollRecoveryUserPrefix } from './recovery';

export function PayrollRecoveryCleanup() {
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
          key.startsWith(payrollRecoveryPrefix) &&
          (!userId || !key.startsWith(payrollRecoveryUserPrefix(userId)))
        )
          sessionStorage.removeItem(key);
      }
    } catch {}
  }, [session.isPending, session.error, userId]);
  return null;
}
