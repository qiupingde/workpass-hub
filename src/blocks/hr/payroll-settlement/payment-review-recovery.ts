export type ReviewAction =
  | 'payment.review.settings'
  | 'payment.review.draft'
  | 'payment.review.approve'
  | 'payment.review.close';
export type ReviewIdentity = {
  userId: string;
  sessionId: string;
  companyId: string;
};
export type ReviewPending = ReviewIdentity & {
  action: ReviewAction;
  data: Record<string, unknown> & { idempotencyKey: string };
};
const actions: ReviewAction[] = [
  'payment.review.settings',
  'payment.review.draft',
  'payment.review.approve',
  'payment.review.close',
];
export const reviewStorageKey = (
  origin: string,
  identity: Pick<ReviewIdentity, 'userId' | 'companyId'>
) =>
  `workpass-payment-review-pending:${encodeURIComponent(origin)}:${encodeURIComponent(identity.userId)}:${encodeURIComponent(identity.companyId)}`;
export function parseReviewPending(
  value: string,
  identity: Pick<ReviewIdentity, 'userId' | 'companyId'>
): ReviewPending {
  if (value.length > 16000) throw Error('Invalid pending request');
  const p: unknown = JSON.parse(value);
  if (!p || typeof p !== 'object' || Array.isArray(p))
    throw Error('Invalid pending request');
  const r = p as Partial<ReviewPending>;
  if (
    r.userId !== identity.userId ||
    r.companyId !== identity.companyId ||
    typeof r.sessionId !== 'string' ||
    !r.sessionId ||
    !actions.includes(r.action as ReviewAction) ||
    !r.data ||
    typeof r.data !== 'object' ||
    Array.isArray(r.data) ||
    typeof r.data.idempotencyKey !== 'string' ||
    r.data.idempotencyKey.length < 8 ||
    r.data.idempotencyKey.length > 120
  )
    throw Error('Invalid pending request');
  return r as ReviewPending;
}
export function snapshotReviewPending(
  identity: ReviewIdentity,
  action: ReviewAction,
  data: Record<string, unknown>,
  key: string
): ReviewPending {
  return parseReviewPending(
    JSON.stringify({
      ...identity,
      action,
      data: { ...data, idempotencyKey: key },
    }),
    identity
  );
}
export const reviewPendingMatchesSession = (
  pending: ReviewPending,
  identity: ReviewIdentity
) =>
  pending.userId === identity.userId &&
  pending.companyId === identity.companyId &&
  pending.sessionId === identity.sessionId;
/** Session is authenticated server-side; the prefix binds a retry key to it. */
export async function reviewSessionKey(sessionId: string, nonce: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(sessionId)
  );
  const prefix = Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  return `${prefix}.${nonce}`;
}
