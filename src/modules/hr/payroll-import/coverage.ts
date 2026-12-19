import { z } from 'zod';

const date = z.iso.date().refine((v) => v >= '2000-01-01' && v <= '2199-12-31');
const schema = z
  .object({ startOn: date, endOn: date })
  .strict()
  .superRefine((v, ctx) => {
    const span =
      Date.parse(`${v.endOn}T00:00:00Z`) - Date.parse(`${v.startOn}T00:00:00Z`);
    if (!Number.isFinite(span) || span < 0 || span > 30 * 86400000)
      ctx.addIssue({
        code: 'custom',
        message: 'Coverage must contain between 1 and 31 dates.',
      });
  });

/** Same date limits as a regular payroll window; this never reserves a window. */
export function parseImportCoverage(raw: unknown) {
  return schema.parse(raw);
}
