/** Not a deployment switch: the public API never passes this capability. */
export function isolatedRosterIntegrationEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env.HR_ROSTER_LEAVE_TEST_GATE === '1'
  );
}
