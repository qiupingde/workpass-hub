type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** UI preference only: tenant authorization always comes from the server. */
export function createCompanyPreference(storage: () => StorageAccess) {
  // Values in this map are used only when the corresponding storage operation
  // failed. This also prevents a failed removal from resurrecting a stale value.
  const fallback = new Map<string, string>();
  const key = (userId: string) => 'hr-company:' + userId;
  return {
    read(userId: string) {
      if (fallback.has(userId)) return fallback.get(userId)!;
      try {
        return storage().getItem(key(userId)) ?? '';
      } catch {
        return '';
      }
    },
    write(userId: string, companyId: string) {
      try {
        storage().setItem(key(userId), companyId);
        fallback.delete(userId);
      } catch {
        fallback.set(userId, companyId);
      }
    },
    clear(userId: string) {
      try {
        storage().removeItem(key(userId));
        fallback.delete(userId);
      } catch {
        fallback.set(userId, '');
      }
    },
  };
}
// Only called from browser effects and event handlers, not during server rendering.
export const companyPreference = createCompanyPreference(
  () => window.localStorage
);
