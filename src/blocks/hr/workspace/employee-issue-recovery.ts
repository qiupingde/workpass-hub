import { useEffect, useState } from 'react';

import {
  employeeIssueRecoveryScope,
  forgetEmployeeIssueRecovery,
  listEmployeeIssueRecovery,
  rememberEmployeeIssueRecovery,
} from './employee-issue-recovery-storage';

const eventName = 'hr:employee-issue-recovery-changed';
type State = {
  identity: string;
  scope: string;
  tokens: string[];
  error: boolean;
};
/** Storage holds an opaque identity hash and random operation keys, never minutes or employee data. */
export function useEmployeeIssueRecovery(companyId: string, userId: string) {
  const identity = JSON.stringify([companyId, userId]);
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    if (!companyId || !userId || typeof window === 'undefined') return;
    let live = true,
      scope = '';
    const refresh = () => {
      if (!live || !scope) return;
      try {
        setState({
          identity,
          scope,
          tokens: listEmployeeIssueRecovery(window.localStorage, scope),
          error: false,
        });
      } catch {
        setState({ identity, scope, tokens: [], error: true });
      }
    };
    void employeeIssueRecoveryScope(companyId, userId)
      .then((value) => {
        if (live) {
          scope = value;
          refresh();
        }
      })
      .catch(() => {
        if (live) setState({ identity, scope: '', tokens: [], error: true });
      });
    window.addEventListener('storage', refresh);
    window.addEventListener(eventName, refresh);
    return () => {
      live = false;
      window.removeEventListener('storage', refresh);
      window.removeEventListener(eventName, refresh);
    };
  }, [companyId, userId, identity]);
  const current = state?.identity === identity ? state : null;
  const change = (requestKey: string, remove: boolean) => {
    if (!current || current.error || !current.scope)
      throw new Error('Recovery storage unavailable');
    try {
      if (remove)
        forgetEmployeeIssueRecovery(
          window.localStorage,
          current.scope,
          requestKey
        );
      else
        rememberEmployeeIssueRecovery(
          window.localStorage,
          current.scope,
          requestKey
        );
    } finally {
      window.dispatchEvent(new Event(eventName));
    }
  };
  return {
    ready: !!current && !current.error,
    error: !!current?.error,
    tokens: current?.tokens ?? [],
    remember: (key: string) => change(key, false),
    forget: (key: string) => change(key, true),
  };
}
