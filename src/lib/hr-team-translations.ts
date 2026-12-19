import { z } from 'zod';

import { supportedLocales } from '@/config/locale';

export const teamTranslationsSchema = z.partialRecord(
  z.enum(supportedLocales),
  z.string().trim().min(1).max(120)
);

/** Old teams and invalid persisted text fall back to the original name. */
export function readTeamTranslations(
  raw: string | null
): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = teamTranslationsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
