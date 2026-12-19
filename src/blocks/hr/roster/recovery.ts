/** Same-tab pending request recovery only. Only original input commands; no credentials or response bodies. */
export const recoveryPrefix = 'workpass-roster-pending:';
export const recoveryUserPrefix = (userId: string) =>
  recoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export const recoveryMaxBytes = 512 * 1024;
export const recoveryTtlMs = 24 * 60 * 60 * 1000;
export interface RecoveryEnvelope<T> {
  version: 1;
  origin: string;
  userId: string;
  companyId: string;
  createdAt: number;
  request: T;
}
export function readRecovery<T>(
  key: string,
  userId: string,
  companyId: string,
  retainExpired?: (request: unknown) => boolean
): { request: T | null; discarded: boolean } {
  if (typeof window === 'undefined') return { request: null, discarded: false };
  try {
    const text = sessionStorage.getItem(key);
    if (!text) return { request: null, discarded: false };
    const value = JSON.parse(text) as RecoveryEnvelope<T>;
    if (
      new TextEncoder().encode(text).byteLength > recoveryMaxBytes ||
      value.version !== 1 ||
      value.origin !== window.location.origin ||
      value.userId !== userId ||
      value.companyId !== companyId ||
      !Number.isFinite(value.createdAt) ||
      value.createdAt > Date.now() + 300000 ||
      (Date.now() - value.createdAt > recoveryTtlMs &&
        !retainExpired?.(value.request)) ||
      !value.request
    )
      throw new Error('Invalid recovery envelope');
    return { request: value.request, discarded: false };
  } catch {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* Nothing can be recovered. */
    }
    return { request: null, discarded: true };
  }
}
export function writeRecovery<T>(
  key: string,
  userId: string,
  companyId: string,
  request: T
) {
  const value: RecoveryEnvelope<T> = {
    version: 1,
    origin: window.location.origin,
    userId,
    companyId,
    createdAt: Date.now(),
    request,
  };
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).byteLength > recoveryMaxBytes)
    throw new Error('Recovery envelope exceeds limit');
  sessionStorage.setItem(key, text);
}
