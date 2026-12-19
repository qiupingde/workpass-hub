import type { WorkspaceState } from './state';

export type Context = Pick<
  WorkspaceState,
  | 'setForm'
  | 'applications'
  | 'run'
  | 'setCompanyId'
  | 'w'
  | 'personId'
  | 'pf'
  | 'memberField'
  | 'appField'
  | 'siteOptions'
  | 'setPayrollEdit'
>;
