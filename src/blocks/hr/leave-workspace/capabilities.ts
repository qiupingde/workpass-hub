export type LeaveCapabilities = {
  selectedFormat: 'fixed-v1' | 'roster-v2' | null;
  roster: {
    read: boolean;
    submit: boolean;
    review: boolean;
    revocationReview: boolean;
  };
  rosterPolicyIds: string[];
};
export const fixedLeaveCapabilities: LeaveCapabilities = {
  selectedFormat: 'fixed-v1',
  roster: {
    read: false,
    submit: false,
    review: false,
    revocationReview: false,
  },
  rosterPolicyIds: [],
};
/** Response is only advisory; every operation remains authorized by the server. */
export function parseLeaveCapabilities(
  value: unknown,
  companyId: string,
  userId: string
): LeaveCapabilities {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('invalid_leave_capabilities');
  const r = value as Record<string, unknown>,
    supported = r.supportedFormats,
    selected = r.selectedFormat,
    flags = r.roster;
  if (
    !Array.isArray(supported) ||
    supported.some((v) => typeof v !== 'string') ||
    !flags ||
    typeof flags !== 'object' ||
    Array.isArray(flags) ||
    !(selected === null || typeof selected === 'string') ||
    (selected !== null && !supported.includes(selected))
  )
    throw new Error('invalid_leave_capabilities');
  const f = flags as Record<string, unknown>;
  if (
    typeof f.read !== 'boolean' ||
    typeof f.submit !== 'boolean' ||
    (f.review !== undefined && typeof f.review !== 'boolean') ||
    (f.revocationReview !== undefined &&
      typeof f.revocationReview !== 'boolean')
  )
    throw new Error('invalid_leave_capabilities');
  if (selected !== 'roster-v2') {
    if (selected !== 'fixed-v1') throw new Error('invalid_leave_capabilities');
    return fixedLeaveCapabilities;
  }
  if (
    r.companyId !== companyId ||
    r.userId !== userId ||
    f.read !== true ||
    !Array.isArray(r.rosterPolicyIds) ||
    r.rosterPolicyIds.some((v) => typeof v !== 'string' || !v) ||
    new Set(r.rosterPolicyIds).size !== r.rosterPolicyIds.length ||
    (f.submit === true && r.rosterPolicyIds.length === 0)
  )
    throw new Error('invalid_leave_capabilities');
  return {
    selectedFormat: 'roster-v2',
    roster: {
      read: true,
      submit: f.submit === true,
      review: f.review === true,
      revocationReview: f.revocationReview === true,
    },
    rosterPolicyIds: r.rosterPolicyIds as string[],
  };
}
