/** Tab-scoped retry record; it contains neither the file nor medical text. */
export type ProofRecord = { id: string; fingerprint: string };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function proofJournalKey(
  user: string,
  company: string,
  request: string
) {
  return `leave-proof-v1:${JSON.stringify([user, company, request])}`;
}

export function readProof(store: Store, key: string): ProofRecord | null {
  const raw = store.getItem(key);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    !('fingerprint' in value) ||
    typeof value.id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.id
    ) ||
    typeof value.fingerprint !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.fingerprint)
  )
    throw new Error('Invalid retry record');
  return { id: value.id, fingerprint: value.fingerprint };
}

export function saveProof(store: Store, key: string, record: ProofRecord) {
  const existing = readProof(store, key);
  if (
    existing &&
    (existing.id !== record.id || existing.fingerprint !== record.fingerprint)
  )
    throw new Error('Retry record changed');
  store.setItem(key, JSON.stringify(record));
  const saved = readProof(store, key);
  if (
    !saved ||
    saved.id !== record.id ||
    saved.fingerprint !== record.fingerprint
  )
    throw new Error('Retry record was not saved');
}

export function clearProof(store: Store, key: string, expected: ProofRecord) {
  const record = readProof(store, key);
  if (
    !record ||
    record.id !== expected.id ||
    record.fingerprint !== expected.fingerprint
  )
    throw new Error('Retry record changed');
  store.removeItem(key);
  if (readProof(store, key) !== null)
    throw new Error('Retry record was not cleared');
}

export async function proofFingerprint(
  file: File,
  fields: { date: string; days: string; clinic: string }
) {
  const hex = (buffer: ArrayBuffer) =>
    Array.from(new Uint8Array(buffer), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
  const content = hex(
    await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  );
  const source = JSON.stringify([
    file.name,
    file.type,
    content,
    fields.date.trim(),
    fields.days.trim(),
    fields.clinic.trim(),
  ]);
  return hex(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  );
}
