/** When the original length is unknown, never reveal all digits of a short account. */
export function safeStoredAccountMask(masked: string) {
  const match = /^\*{4}(\d{0,4})$/.exec(masked);
  if (!match || match[1].length < 4) return '****';
  return `****${match[1].slice(-3)}`;
}
