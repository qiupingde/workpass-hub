/** Same-tab journal for one unresolved company setting change. */
export type ClaimSettingRequest = {
  enabled: boolean;
  version: number;
  reason: string;
  idempotencyKey: string;
};
type Identity = { origin: string; userId: string; companyId: string };
type Envelope = Identity & { schema: 1; request: ClaimSettingRequest };
export const claimSettingJournalKey = (identity: Identity) =>
  'workpass-claim-setting:' +
  [identity.origin, identity.userId, identity.companyId]
    .map(encodeURIComponent)
    .join(':');
function validRequest(v: unknown): v is ClaimSettingRequest {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  return (
    Object.keys(r).sort().join(',') ===
      'enabled,idempotencyKey,reason,version' &&
    typeof r.enabled === 'boolean' &&
    Number.isSafeInteger(r.version) &&
    Number(r.version) >= 0 &&
    typeof r.reason === 'string' &&
    r.reason.trim() === r.reason &&
    r.reason.length > 0 &&
    r.reason.length <= 500 &&
    typeof r.idempotencyKey === 'string' &&
    r.idempotencyKey.length >= 8 &&
    r.idempotencyKey.length <= 120
  );
}
export function readClaimSettingJournal(
  storage: Storage,
  identity: Identity
): ClaimSettingRequest | null {
  const raw = storage.getItem(claimSettingJournalKey(identity));
  if (raw === null) return null;
  if (raw.length > 5000) throw new Error('Invalid setting recovery record');
  const v: unknown = JSON.parse(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new Error('Invalid setting recovery record');
  const e = v as Envelope;
  if (
    e.schema !== 1 ||
    e.origin !== identity.origin ||
    e.userId !== identity.userId ||
    e.companyId !== identity.companyId ||
    !validRequest(e.request)
  )
    throw new Error('Invalid setting recovery record');
  return e.request;
}
export function writeClaimSettingJournal(
  storage: Storage,
  identity: Identity,
  request: ClaimSettingRequest
) {
  if (!validRequest(request)) throw new Error('Invalid setting request');
  const key = claimSettingJournalKey(identity);
  const raw = JSON.stringify({ schema: 1, ...identity, request });
  storage.setItem(key, raw);
  if (storage.getItem(key) !== raw)
    throw new Error('Setting recovery is unavailable');
}
export function clearClaimSettingJournal(
  storage: Storage,
  identity: Identity,
  request: ClaimSettingRequest
) {
  const key = claimSettingJournalKey(identity);
  const current = readClaimSettingJournal(storage, identity);
  if (!current || JSON.stringify(current) !== JSON.stringify(request))
    throw new Error('Setting recovery changed');
  storage.removeItem(key);
  if (storage.getItem(key) !== null)
    throw new Error('Setting recovery is unavailable');
}
