export type ClaimView = 'own' | 'review' | 'finance';
export interface ClaimViewCapabilities {
  personId: string | null;
  capabilities: {
    review: boolean;
    readPending?: boolean;
    readOwn?: boolean;
    pay: boolean;
  };
}
/** A URL is a request, never an authorization. Legacy servers lack readPending. */
export function claimView(
  requested: ClaimView,
  config: ClaimViewCapabilities | undefined
): ClaimView {
  if (!config) return requested;
  const canReadPending =
    config.capabilities.readPending ?? config.capabilities.review;
  if (requested === 'review' && canReadPending) return 'review';
  if (requested === 'finance' && config.capabilities.pay) return 'finance';
  const canReadOwn = !!config.personId && (config.capabilities.readOwn ?? true);
  if (requested === 'own' && canReadOwn) return 'own';
  if (canReadOwn) return 'own';
  if (config.capabilities.pay) return 'finance';
  return 'review';
}
export function initialClaimView(search: string): ClaimView {
  return new URLSearchParams(search).get('view') === 'pending'
    ? 'review'
    : 'own';
}

export interface PayrollClaimFocus {
  personId: string;
  startMonth: string;
  endMonth: string;
}
export function payrollClaimFocus(
  search: string
): PayrollClaimFocus | 'invalid' | null {
  const q = new URLSearchParams(search);
  if (q.get('view') !== 'pending') return null;
  if (!['personId', 'startMonth', 'endMonth'].some((key) => q.has(key)))
    return null;
  const personId = q.get('personId') || '';
  const startMonth = q.get('startMonth') || '';
  const endMonth = q.get('endMonth') || '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/;
  const num = (v: string) => Number(v.slice(0, 4)) * 12 + Number(v.slice(5));
  if (
    !/^[a-zA-Z0-9_.:-]{1,120}$/.test(personId) ||
    !month.test(startMonth) ||
    !month.test(endMonth) ||
    num(endMonth) < num(startMonth) ||
    num(endMonth) - num(startMonth) > 2
  )
    return 'invalid';
  return { personId, startMonth, endMonth };
}

/** Reject stale or malformed focused responses before showing any rows. */
export function isPayrollClaimPage(
  value: unknown,
  focus: PayrollClaimFocus
): boolean {
  if (!value || typeof value !== 'object') return false;
  const page = value as Record<string, unknown>;
  if (
    page.personId !== focus.personId ||
    page.startMonth !== focus.startMonth ||
    page.endMonth !== focus.endMonth ||
    !Array.isArray(page.items) ||
    page.items.some(
      (row) =>
        !row || typeof row !== 'object' || row.personId !== focus.personId
    )
  )
    return false;
  if (page.nextCursor === null) return true;
  if (!page.nextCursor || typeof page.nextCursor !== 'object') return false;
  const cursor = page.nextCursor as Record<string, unknown>;
  return (
    typeof cursor.createdAt === 'number' &&
    Number.isSafeInteger(cursor.createdAt) &&
    cursor.createdAt >= 0 &&
    typeof cursor.id === 'string' &&
    /^[a-zA-Z0-9_.:-]{1,120}$/.test(cursor.id)
  );
}

export function isPendingClaimPage(value: unknown, companyId: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const page = value as Record<string, unknown>;
  if (
    page.companyId !== companyId ||
    !Array.isArray(page.items) ||
    page.items.some(
      (row) =>
        !row || typeof row !== 'object' || typeof row.personId !== 'string'
    )
  )
    return false;
  if (page.nextCursor === null) return true;
  if (!page.nextCursor || typeof page.nextCursor !== 'object') return false;
  const cursor = page.nextCursor as Record<string, unknown>;
  return (
    typeof cursor.createdAt === 'number' &&
    Number.isSafeInteger(cursor.createdAt) &&
    cursor.createdAt >= 0 &&
    typeof cursor.id === 'string' &&
    /^[a-zA-Z0-9_.:-]{1,120}$/.test(cursor.id)
  );
}

export function isOwnClaimPage(
  value: unknown,
  companyId: string,
  personId: string
): boolean {
  if (!isPendingClaimPage(value, companyId)) return false;
  const page = value as {
    personId?: unknown;
    items: Array<{ personId?: unknown }>;
  };
  return (
    page.personId === personId &&
    page.items.every((row) => row.personId === personId)
  );
}

/** Reject malformed, repeated or cross-company finance pages. */
export function isFinanceClaimPage(
  value: unknown,
  companyId: string,
  previous: { createdAt: number; id: string } | null
): boolean {
  if (!isPendingClaimPage(value, companyId)) return false;
  const page = value as {
    items: Array<Record<string, unknown>>;
    nextCursor: { createdAt: number; id: string } | null;
  };
  if (page.items.length > 20) return false;
  let prior = previous;
  for (const row of page.items) {
    if (
      typeof row.id !== 'string' ||
      !/^[a-zA-Z0-9_.:-]{1,120}$/.test(row.id) ||
      typeof row.createdAt !== 'number' ||
      !Number.isSafeInteger(row.createdAt) ||
      row.createdAt < 0 ||
      !['approved', 'partially_paid', 'paid'].includes(String(row.status))
    )
      return false;
    if (
      prior &&
      !(
        row.createdAt < prior.createdAt ||
        (row.createdAt === prior.createdAt && row.id < prior.id)
      )
    )
      return false;
    prior = { createdAt: row.createdAt, id: row.id };
  }
  return (
    page.nextCursor === null ||
    (page.items.length === 20 &&
      !!prior &&
      page.nextCursor.id === prior.id &&
      page.nextCursor.createdAt === prior.createdAt)
  );
}
