import { safeStoredAccountMask } from './hr-account-mask';

/** Redact bank audit projections without changing the stored audit evidence. */
export function safeBankAuditJson(input: string | null): string | null {
  if (input === null) return null;
  if (input.length > 1_000_000) return null;
  try {
    const root: unknown = JSON.parse(input);
    if (!root || typeof root !== 'object') return null;
    let nodes = 0;
    let changed = false;
    const visit = (value: unknown, depth: number): void => {
      if (++nodes > 10_000 || depth > 32)
        throw Error('Audit projection too complex');
      if (!value || typeof value !== 'object') return;
      for (const [key, field] of Object.entries(value)) {
        const record = value as Record<string, unknown>;
        if (['accountMasked', 'debitAccountMasked'].includes(key)) {
          if (field !== null) {
            const safe =
              typeof field === 'string' ? safeStoredAccountMask(field) : '****';
            if (safe !== field) {
              record[key] = safe;
              changed = true;
            }
          }
        } else if (['bankAccount', 'debitAccount'].includes(key)) {
          if (field !== null) {
            record[key] = '****';
            changed = true;
          }
        } else if (key.endsWith('Json') && typeof field === 'string') {
          if (field.length > 200_000)
            throw Error('Nested audit projection too large');
          try {
            const nested: unknown = JSON.parse(field);
            const wasChanged = changed;
            changed = false;
            visit(nested, depth + 1);
            const nestedChanged = changed;
            changed = wasChanged || nestedChanged;
            if (nestedChanged) record[key] = JSON.stringify(nested);
          } catch {
            record[key] = null;
            changed = true;
          }
        } else visit(field, depth + 1);
      }
    };
    visit(root, 0);
    return changed ? JSON.stringify(root) : input;
  } catch {
    return null;
  }
}
