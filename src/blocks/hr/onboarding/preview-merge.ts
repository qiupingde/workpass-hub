/** IPA extraction is a proposal. Never overwrite values already entered by a reviewer. */
export function mergeIpaProposal(existing: string, incoming: string) {
  if (!existing.trim()) return { value: incoming, conflict: false };
  return { value: existing, conflict: existing.trim() !== incoming.trim() };
}
