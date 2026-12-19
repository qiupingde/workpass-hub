/** Components with unsaved work may cancel state-only workspace navigation. */
export function allowWorkspaceDraftNavigation(): boolean {
  return (
    typeof window === 'undefined' ||
    window.dispatchEvent(
      new Event('hr:workspace-draft-navigation', { cancelable: true })
    )
  );
}
