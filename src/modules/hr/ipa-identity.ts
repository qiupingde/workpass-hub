/**
 * Compares a source document (IPA or passport scan) with the stored profile
 * it is being attached to. Shared by the review dialogs and the server, which
 * repeats the check authoritatively before anything is written.
 */
export const IDENTITY_FIELDS = [
  'fullName',
  'passportNumber',
  'fin',
  'dob',
] as const;
export type IdentityField = (typeof IDENTITY_FIELDS)[number];
type Identity = Partial<Record<string, unknown>>;

export function normalizeIdentity(field: string, value: unknown) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  if (['passportNumber', 'fin', 'wpNumber'].includes(field))
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (['fullName', 'nationality', 'occupation'].includes(field))
    return raw
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return raw.toLowerCase();
}

export const sameValue = (field: string, a: unknown, b: unknown) =>
  normalizeIdentity(field, a) === normalizeIdentity(field, b);

export type FieldConflict = { field: string; stored: string; incoming: string };

/** Fields where both sides have a value and the values differ. */
export function fieldConflicts(
  stored: Identity,
  incoming: Identity,
  fields: readonly string[]
): FieldConflict[] {
  return fields.flatMap((field) => {
    const a = normalizeIdentity(field, stored[field]);
    const b = normalizeIdentity(field, incoming[field]);
    return a && b && a !== b
      ? [
          {
            field,
            stored: String(stored[field] ?? '').trim(),
            incoming: String(incoming[field] ?? '').trim(),
          },
        ]
      : [];
  });
}

export type IdentityAssessment = {
  /**
   * match: nothing contradicts the profile.
   * review: same person by passport/FIN or by name + date of birth, but some
   *   identity fields differ (e.g. a renewed passport or a spelling fix).
   * mismatch: the document looks like a different person.
   */
  status: 'match' | 'review' | 'mismatch';
  conflicts: FieldConflict[];
};

export function assessIdentity(
  stored: Identity,
  source: Identity
): IdentityAssessment {
  const conflicts = fieldConflicts(stored, source, IDENTITY_FIELDS);
  if (!conflicts.length) return { status: 'match', conflicts };
  const differs = (f: IdentityField) => conflicts.some((c) => c.field === f);
  const agrees = (f: IdentityField) =>
    !!normalizeIdentity(f, stored[f]) &&
    normalizeIdentity(f, stored[f]) === normalizeIdentity(f, source[f]);
  // A FIN is issued once per foreign worker; a different FIN is another person.
  if (differs('fin')) return { status: 'mismatch', conflicts };
  if (agrees('fin') || agrees('passportNumber'))
    return { status: 'review', conflicts };
  // New passport number: acceptable as a renewal only when name and DOB agree.
  if (agrees('fullName') && agrees('dob'))
    return { status: 'review', conflicts };
  return { status: 'mismatch', conflicts };
}
