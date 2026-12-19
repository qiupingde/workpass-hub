export function payrollSettlementReturnPath(
  companyId: string,
  scope: string | undefined
): string {
  const params = new URLSearchParams();
  if (companyId) params.set('companyId', companyId);
  if (scope === 'mine') params.set('scope', 'mine');
  const query = params.toString();
  return '/hr-payroll-settlement' + (query ? '?' + query : '');
}

/** Preserve supported payroll deep links through sign-in without propagating unrelated query parameters. */
export function payrollSignInReturnPath(
  page: 'adjustments' | 'settlement',
  search: string
): string {
  const source = new URLSearchParams(search);
  const keep =
    page === 'adjustments'
      ? [
          'companyId',
          'scope',
          'id',
          'originalPayrollId',
          'leaveSource',
          'leaveSourceId',
          'leaveRequestId',
        ]
      : ['companyId', 'scope', 'id'];
  const query = new URLSearchParams();
  for (const key of keep) {
    const value = source.get(key);
    if (
      value &&
      (key !== 'scope' || value === 'mine' || value === 'management')
    )
      query.set(key, value);
  }
  const suffix = query.toString();
  return '/hr-payroll-' + page + (suffix ? '?' + suffix : '');
}
