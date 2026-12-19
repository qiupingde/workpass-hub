const prefix = 'workpass.employee-reset-recovery.v1:';
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function employeeResetRecoveryScope(
  companyId: string,
  userId: string
) {
  const input = new TextEncoder().encode(
    JSON.stringify(['employee-reset-recovery-v1', companyId, userId])
  );
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}
function storageKey(scope: string, requestKey: string) {
  if (!/^[0-9a-f]{64}$/.test(scope) || !uuid.test(requestKey))
    throw new Error('Invalid recovery identifier');
  return `${prefix}${scope}:${requestKey}`;
}
export function listEmployeeResetRecovery(
  storage: Storage,
  scope: string
): string[] {
  if (!/^[0-9a-f]{64}$/.test(scope) || storage.length > 10000)
    throw new Error('Recovery storage unavailable');
  const match = `${prefix}${scope}:`,
    result: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name?.startsWith(match)) continue;
    const key = name.slice(match.length);
    if (!uuid.test(key) || storage.getItem(name) !== '1')
      throw new Error('Recovery storage invalid');
    result.push(key);
    if (result.length > 100) throw new Error('Too many recovery entries');
  }
  return result.sort();
}
export function rememberEmployeeResetRecovery(
  storage: Storage,
  scope: string,
  requestKey: string
) {
  const name = storageKey(scope, requestKey);
  const existing = listEmployeeResetRecovery(storage, scope);
  if (!existing.includes(requestKey) && existing.length)
    throw new Error('Resolve existing recovery first');
  storage.setItem(name, '1');
  if (storage.getItem(name) !== '1')
    throw new Error('Recovery storage unavailable');
}
export function forgetEmployeeResetRecovery(
  storage: Storage,
  scope: string,
  requestKey: string
) {
  const name = storageKey(scope, requestKey);
  if (storage.getItem(name) === null) return;
  if (storage.getItem(name) !== '1') throw new Error('Recovery key changed');
  storage.removeItem(name);
  if (storage.getItem(name) !== null)
    throw new Error('Recovery storage unavailable');
}
