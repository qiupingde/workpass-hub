/** Dedicated sources open their exact reader; all legacy types stay with the caller. */
export function payrollWindowSourceHref(
  companyId: string,
  source: { type: string; id: string }
): string | null {
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    source.type !== 'payroll_window' ||
    !id.test(companyId) ||
    !id.test(source.id)
  )
    return null;
  return (
    '/hr-payroll-settlement?' +
    new URLSearchParams({ companyId, id: source.id, scope: 'management' })
  );
}
