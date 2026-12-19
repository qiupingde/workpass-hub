/** Render/write gate for workspace data; a stale tenant must never become the active workspace. */
type WorkspaceIdentity = {
  company?: { id?: string } | null;
  companies?: Array<{ id?: string }>;
  membership?: {
    id?: string;
    userId?: string;
    companyId?: string;
    active?: boolean;
  } | null;
};
export function workspaceIdentityState(input: {
  sessionPending: boolean;
  sessionError: unknown;
  userId: string;
  sessionId: string;
  requestedCompanyId: string | null;
  urlCompanyId: string | null;
  localCompanyId: string;
  querySuccess: boolean;
  queryError: boolean;
  queryFetching: boolean;
  placeholder: boolean;
  freshForSelection: boolean;
  workspace: WorkspaceIdentity | null | undefined;
}): 'loading' | 'error' | 'empty' | 'ready' {
  if (input.sessionPending) return 'loading';
  if (input.sessionError) return 'error';
  if (!input.userId || !input.sessionId) return 'loading';
  if (input.requestedCompanyId === null) return 'loading';
  if (input.queryError) return 'error';
  if (
    !input.querySuccess ||
    input.placeholder ||
    (input.queryFetching && !input.freshForSelection)
  )
    return 'loading';
  const w = input.workspace;
  if (!w) return 'loading';
  if (!w.company)
    return !input.requestedCompanyId &&
      !input.urlCompanyId &&
      !input.localCompanyId &&
      Array.isArray(w.companies) &&
      w.companies.length === 0 &&
      !w.membership
      ? 'empty'
      : 'loading';
  const id = w.company.id;
  if (
    !id ||
    !w.membership?.id ||
    !w.membership.active ||
    w.membership.userId !== input.userId ||
    w.membership.companyId !== id
  )
    return 'error';
  if (
    (input.requestedCompanyId && input.requestedCompanyId !== id) ||
    (input.urlCompanyId && input.urlCompanyId !== id) ||
    (input.localCompanyId && input.localCompanyId !== id)
  )
    return input.queryFetching ? 'loading' : 'error';
  return 'ready';
}
/** Return the verified target, or null when a command must be refused. */
export function workspaceWriteTarget(input: {
  access: 'loading' | 'error' | 'empty' | 'ready';
  verifiedCompanyId: string | null | undefined;
  latestSelection: string;
  action: string;
}): string | null {
  if (
    input.access === 'ready' &&
    input.verifiedCompanyId &&
    (!input.latestSelection ||
      input.latestSelection === input.verifiedCompanyId)
  )
    return input.verifiedCompanyId;
  if (
    input.access === 'empty' &&
    !input.latestSelection &&
    input.action === 'company.create'
  )
    return '';
  return null;
}
