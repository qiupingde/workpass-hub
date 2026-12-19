/** The posting month is a filter/accounting value, never a substitute for a window's actual dates. */
export function workspacePayrollPeriod(row: {
  windowId: string | null;
  period: string;
  actualStartOn?: string;
  actualEndOn?: string;
  settlementKind?: string;
}) {
  if (!row.windowId && row.settlementKind !== 'adjustment_payable')
    return row.period;
  if (!row.actualStartOn || !row.actualEndOn) return '—';
  return `${row.actualStartOn} – ${row.actualEndOn}`;
}

/** Source and adjustment payrolls use the versioned settlement workspace. */
export function workspacePayrollUsesSettlement(row: {
  windowId?: unknown;
  mode?: unknown;
  adjustmentCaseId?: unknown;
}) {
  return !!row.windowId || row.mode === 'source' || !!row.adjustmentCaseId;
}

export function workspacePayrollOutstanding(
  rows: readonly { status: string; unpaidCents?: number | null }[]
): number | null {
  let total = 0;
  for (const row of rows) {
    if (row.status !== 'approved') continue;
    if (
      row.unpaidCents == null ||
      !Number.isSafeInteger(row.unpaidCents) ||
      row.unpaidCents < 0
    )
      return null;
    total += row.unpaidCents;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

export function workspacePayrollHref(companyId: string, payrollId: string) {
  return (
    '/hr-payroll-settlement?' +
    new URLSearchParams({ companyId, id: payrollId, scope: 'management' })
  );
}
