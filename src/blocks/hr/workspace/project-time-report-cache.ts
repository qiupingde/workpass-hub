import type { QueryClient } from '@tanstack/react-query';

export type ProjectTimeReportScope = {
  userId: string;
  sessionId: string;
  companyId: string;
};
export const projectTimeReportKey = (scope: ProjectTimeReportScope) =>
  [
    'project-time-quantities',
    scope.userId,
    scope.sessionId,
    scope.companyId,
  ] as const;
export const projectTimePendingKey = (scope: ProjectTimeReportScope) =>
  [
    'project-time-quantities-pending',
    scope.userId,
    scope.sessionId,
    scope.companyId,
  ] as const;

/** Keep the report hidden until every local allocation write has a known result. */
export function beginProjectTimeReportWrite(
  client: QueryClient,
  scope: ProjectTimeReportScope,
  operation: string
) {
  client.setQueryData<string[]>(
    projectTimePendingKey(scope),
    (existing = []) =>
      existing.includes(operation) ? existing : [...existing, operation]
  );
  void client.cancelQueries({ queryKey: projectTimeReportKey(scope) });
  void client.invalidateQueries({
    queryKey: projectTimeReportKey(scope),
    refetchType: 'none',
  });
}

export function finishProjectTimeReportWrite(
  client: QueryClient,
  scope: ProjectTimeReportScope,
  operation: string
) {
  void client.invalidateQueries({
    queryKey: projectTimeReportKey(scope),
    refetchType: 'none',
  });
  client.setQueryData<string[]>(projectTimePendingKey(scope), (existing = []) =>
    existing.filter((value) => value !== operation)
  );
}
