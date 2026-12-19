import { z } from 'zod';

export const contactFields = [
  'phone',
  'homeCountryAddress',
  'singaporeAddress',
  'emergencyContactName',
  'emergencyContactRelationship',
  'emergencyContactPhone',
] as const;
export type ContactField = (typeof contactFields)[number];
const rowSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  personId: z.string().min(1),
  applicantId: z.string().min(1),
  personName: z.string().nullable(),
  personnelCode: z.string().nullable(),
  snapshotFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  beforeJson: z.string(),
  changesJson: z.string(),
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  version: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  reviewReason: z.string().nullable(),
});
const cursorSchema = z.object({
  createdAt: z.number().int().nonnegative(),
  id: z.string().min(1),
});
const pageSchema = z.object({
  items: z.array(rowSchema).max(50),
  nextCursor: cursorSchema.nullable(),
});
export type ProfileRow = z.infer<typeof rowSchema>;
export type Cursor = z.infer<typeof cursorSchema>;
export function parseProfilePage(
  value: unknown,
  companyId: string,
  focusId?: string | null
) {
  const parsed = pageSchema.parse(value);
  if (parsed.items.some((item) => item.companyId !== companyId))
    throw new Error('Invalid company');
  if (
    focusId &&
    (parsed.items.length > 1 ||
      parsed.nextCursor ||
      parsed.items.some((item) => item.id !== focusId))
  )
    throw new Error('Invalid focused record');
  return parsed;
}
/** Reject unknown fields or mismatched snapshots; never hide corrupt data. */
export function profileChanges(
  row: ProfileRow
): Array<{ field: ContactField; before: string; after: string }> | null {
  try {
    const before = JSON.parse(row.beforeJson),
      after = JSON.parse(row.changesJson);
    if (
      !before ||
      !after ||
      Array.isArray(before) ||
      Array.isArray(after) ||
      typeof before !== 'object' ||
      typeof after !== 'object'
    )
      return null;
    const keys = Object.keys(after);
    if (
      !keys.length ||
      keys.length !== Object.keys(before).length ||
      keys.some(
        (key) =>
          !contactFields.includes(key as ContactField) ||
          !Object.hasOwn(before, key) ||
          typeof before[key] !== 'string' ||
          typeof after[key] !== 'string' ||
          after[key] !== after[key].trim()
      )
    )
      return null;
    return keys.map((key) => ({
      field: key as ContactField,
      before: before[key],
      after: after[key],
    }));
  } catch {
    return null;
  }
}
