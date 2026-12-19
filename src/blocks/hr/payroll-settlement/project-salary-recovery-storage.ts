const prefix = 'workpass.project-salary-recovery.v1:';
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function projectSalaryRecoveryScope(
  companyId: string,
  userId: string
) {
  const input = new TextEncoder().encode(
    JSON.stringify(['project-salary-recovery-v1', companyId, userId])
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
export function listProjectSalaryRecovery(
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
    if (!uuid.test(key) || !['1', '2'].includes(storage.getItem(name) ?? ''))
      throw new Error('Recovery storage invalid');
    result.push(key);
    if (result.length > 100) throw new Error('Too many recovery entries');
  }
  return result.sort();
}
export function rememberProjectSalaryRecovery(
  storage: Storage,
  scope: string,
  requestKey: string,
  version: 1 | 2 = 1
) {
  const name = storageKey(scope, requestKey);
  const existing = listProjectSalaryRecovery(storage, scope);
  if (!existing.includes(requestKey) && existing.length)
    throw new Error('Resolve existing recovery first');
  const current = storage.getItem(name);
  if (current !== null && current !== String(version))
    throw new Error('Recovery version changed');
  storage.setItem(name, String(version));
  if (storage.getItem(name) !== String(version))
    throw new Error('Recovery storage unavailable');
}
export function forgetProjectSalaryRecovery(
  storage: Storage,
  scope: string,
  requestKey: string
) {
  const name = storageKey(scope, requestKey);
  if (storage.getItem(name) === null) return;
  if (!['1', '2'].includes(storage.getItem(name) ?? ''))
    throw new Error('Recovery key changed');
  storage.removeItem(name);
  if (storage.getItem(name) !== null)
    throw new Error('Recovery storage unavailable');
}

export function projectSalaryRecoveryVersion(
  storage: Storage,
  scope: string,
  requestKey: string
): 1 | 2 {
  const value = storage.getItem(storageKey(scope, requestKey));
  if (value === '1') return 1;
  if (value === '2') return 2;
  throw new Error('Recovery key changed');
}
