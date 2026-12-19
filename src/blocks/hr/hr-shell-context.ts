import { createContext, useContext } from 'react';

import type { FinanceTab, Tab, TeamTab } from './workspace/types';

export type HrHomeNavigation = {
  tab: Tab;
  teamTab: TeamTab;
  financeTab: FinanceTab;
};
export type HrShellBridge = {
  requestedCompanyId: string | null;
  urlCompanyId: string | null;
  publishHome: (
    navigation: HrHomeNavigation,
    go: (next: HrHomeNavigation) => void
  ) => void;
  publishCompany: (companyId: string) => void;
  publishContactLock: (locked: boolean) => void;
  requestSignOut: () => void;
};
export const HrShellContext = createContext<HrShellBridge | null>(null);
export function useHrShellBridge() {
  return useContext(HrShellContext);
}
