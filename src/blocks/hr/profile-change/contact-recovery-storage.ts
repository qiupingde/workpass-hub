const prefix = 'workpass.contact-recovery.v1:';
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type ContactRecoveryOperation = 'submit' | 'cancel';
export type ContactRecoveryToken = {
  requestKey: string;
  operation: ContactRecoveryOperation;
};

/** Only a hashed identity scope, random operation key and operation type reach storage. */
export async function contactRecoveryScope(
  companyId: string,
  userId: string,
  personId: string
) {
  const input = new TextEncoder().encode(
    JSON.stringify(['contact-recovery-v1', companyId, userId, personId])
  );
  const hash = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}
function key(scope: string, requestKey: string) {
  if (!/^[0-9a-f]{64}$/.test(scope) || !uuid.test(requestKey))
    throw new Error('Invalid recovery identifier');
  return `${prefix}${scope}:${requestKey}`;
}
export function listContactRecovery(
  storage: Storage,
  scope: string
): ContactRecoveryToken[] {
  if (!/^[0-9a-f]{64}$/.test(scope) || storage.length > 10000)
    throw new Error('Recovery storage unavailable');
  const match = `${prefix}${scope}:`,
    items: ContactRecoveryToken[] = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name?.startsWith(match)) continue;
    const requestKey = name.slice(match.length),
      operation = storage.getItem(name);
    if (
      !uuid.test(requestKey) ||
      (operation !== 'submit' && operation !== 'cancel')
    )
      throw new Error('Recovery storage invalid');
    items.push({ requestKey, operation });
    if (items.length > 100) throw new Error('Too many recovery entries');
  }
  return items.sort((a, b) => a.requestKey.localeCompare(b.requestKey));
}
export function saveContactRecovery(
  storage: Storage,
  scope: string,
  token: ContactRecoveryToken
) {
  const name = key(scope, token.requestKey);
  if (token.operation !== 'submit' && token.operation !== 'cancel')
    throw new Error('Invalid recovery operation');
  const existing = storage.getItem(name);
  if (existing !== null && existing !== token.operation)
    throw new Error('Recovery key conflict');
  if (existing === null && listContactRecovery(storage, scope).length)
    throw new Error('Resolve existing recovery first');
  storage.setItem(name, token.operation);
  if (storage.getItem(name) !== token.operation)
    throw new Error('Recovery storage unavailable');
}
export function removeContactRecovery(
  storage: Storage,
  scope: string,
  token: ContactRecoveryToken
) {
  const name = key(scope, token.requestKey);
  if (storage.getItem(name) !== token.operation)
    throw new Error('Recovery key changed');
  storage.removeItem(name);
  if (storage.getItem(name) !== null)
    throw new Error('Recovery storage unavailable');
}
