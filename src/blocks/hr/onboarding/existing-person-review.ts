/** Confirmation is only valid for the exact person version the operator saw. */
export function reviewedExistingPerson(
  person: { id: string; version: number } | undefined,
  confirmed: { id: string; version: number } | null
): boolean {
  return (
    !!person &&
    confirmed?.id === person.id &&
    confirmed.version === person.version
  );
}

/** An uncertain or mismatched selection must not claim an existing link. */
export function onboardingCompletionKey(
  selectedId: string | undefined,
  resultId: unknown
) {
  return selectedId && selectedId === resultId
    ? 'completedExisting'
    : 'completed';
}
