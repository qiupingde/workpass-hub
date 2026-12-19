/** Build a fixed internal destination, retaining only supported leave deep-link parameters. */
export function leaveSignInReturnPath(
  page: 'leave' | 'entitlements',
  search: string
): string {
  const source = new URLSearchParams(search);
  const keys =
    page === 'entitlements'
      ? [
          'companyId',
          'accountId',
          'lotId',
          'revocationId',
          'requestId',
          'personId',
          'leaveId',
        ]
      : ['companyId', 'requestId', 'scope', 'view', 'section'];
  const params = new URLSearchParams();
  for (const key of keys) {
    const value = source.get(key);
    if (!value) continue;
    if (key === 'scope' && value !== 'mine' && value !== 'review') continue;
    if (key === 'view' && value !== 'configuration') continue;
    if (key === 'section' && value !== 'workCalendar') continue;
    params.set(key, value);
  }
  const query = params.toString();
  return (
    (page === 'entitlements' ? '/hr-leave-entitlements' : '/hr-leave') +
    (query ? '?' + query : '')
  );
}
