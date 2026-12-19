/** Test-only switch: not a deployment feature flag. */
export function isolatedLeaveReassignmentEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env.HR_LEAVE_REASSIGN_TEST_GATE === '1'
  );
}
