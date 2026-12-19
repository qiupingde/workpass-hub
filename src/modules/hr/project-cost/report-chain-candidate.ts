import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { z } from 'zod';

import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import {
  candidateProjectSchema,
  candidateWageTotals,
  mergeCandidateProjects,
} from './report-chain-projects';
import {
  openCandidateWageMarker,
  readCandidateWagePage,
} from './report-revision-candidate';

// A bounded experiment, not a production token format or a complete cost report.
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const stateSchema = z
  .object({
    v: z.literal(5),
    company: z.string().min(1).max(100),
    user: z.string().min(1).max(100),
    session: z.string().min(1).max(100),
    period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
    expires: z.number().int().positive(),
    marker: z
      .object({ epoch: z.string().regex(/^[0-9a-f]{32}$/), revision: money })
      .strict(),
    after: z.string().min(1).max(100).nullable(),
    pages: z.number().int().min(0).max(1000),
    count: z.number().int().min(0).max(10000),
    fixed: money,
    normal: money,
    overtime: money,
    fixedUnallocated: money,
    normalUnallocated: money,
    overtimeUnallocated: money,
    approvedGross: money,
    excludedGrossEarnings: money,
    projects: z.array(candidateProjectSchema).max(200),
  })
  .strict()
  .refine(
    (v) => new Set(v.projects.map((p) => p.id)).size === v.projects.length
  );
type State = z.infer<typeof stateSchema>;

function key() {
  const value = process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET;
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE !== '1' ||
    !value ||
    Buffer.byteLength(value) < 32
  )
    throw new HrError('Project wage chain candidate is unavailable.', 404);
  return value;
}
function invalid(): never {
  throw new HrError('Invalid or expired project wage continuation.', 409);
}
// Versioned and domain-separated for the test experiment only. Key management,
// rotation and an authenticated public transport remain production work.
const tokenVersion = 'wage-candidate-v6';
const tokenAad = Buffer.from(tokenVersion, 'utf8');
function encryptionKey() {
  return createHash('sha256')
    .update(tokenVersion)
    .update('\0')
    .update(key())
    .digest();
}
function sessionBinding(session: string) {
  return createHmac('sha256', key())
    .update('session\0')
    .update(session)
    .digest('hex');
}
function seal(state: State) {
  const plaintext = Buffer.from(
    JSON.stringify(stateSchema.parse(state)),
    'utf8'
  );
  if (plaintext.length > 75_000)
    throw new HrError('Project wage candidate exceeds capacity.', 409);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  cipher.setAAD(tokenAad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return [
    tokenVersion,
    nonce.toString('base64url'),
    ciphertext.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
  ].join('.');
}
function verify(token: string, ctx: HrContext, session: string) {
  if (typeof token !== 'string' || token.length > 100_100) return invalid();
  const parts = token.split('.');
  if (
    parts.length !== 4 ||
    parts[0] !== tokenVersion ||
    !/^[A-Za-z0-9_-]{16}$/.test(parts[1]!) ||
    !/^[A-Za-z0-9_-]+$/.test(parts[2]!) ||
    !/^[A-Za-z0-9_-]{22}$/.test(parts[3]!)
  )
    return invalid();
  let state: State;
  try {
    const nonce = Buffer.from(parts[1]!, 'base64url');
    const ciphertext = Buffer.from(parts[2]!, 'base64url');
    const tag = Buffer.from(parts[3]!, 'base64url');
    // Require canonical encodings to avoid multiple textual forms of a token.
    if (
      nonce.length !== 12 ||
      tag.length !== 16 ||
      ciphertext.length > 75_000 ||
      nonce.toString('base64url') !== parts[1] ||
      ciphertext.toString('base64url') !== parts[2] ||
      tag.toString('base64url') !== parts[3]
    )
      return invalid();
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), nonce);
    decipher.setAAD(tokenAad);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    state = stateSchema.parse(JSON.parse(plaintext.toString('utf8')));
  } catch {
    return invalid();
  }
  if (
    state.company !== ctx.companyId ||
    state.user !== ctx.userId ||
    state.session !== sessionBinding(session) ||
    Date.now() >= state.expires
  )
    return invalid();
  return state;
}
function plus(a: number, b: number) {
  const n = a + b;
  if (!Number.isSafeInteger(n) || n < 0)
    throw new HrError('Project wage candidate exceeds capacity.', 409);
  return n;
}
export async function openCandidateWageChain(
  ctx: HrContext,
  period: string,
  session: string
) {
  key();
  if (!session || session.length > 100) return invalid();
  // Validate period before opening a marker or producing any token.
  if (!/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(period)) return invalid();
  const marker = await openCandidateWageMarker(ctx, session);
  return seal({
    v: 5,
    company: ctx.companyId,
    user: ctx.userId,
    session: sessionBinding(session),
    period,
    expires: Date.now() + 15 * 60_000,
    marker,
    after: null,
    pages: 0,
    count: 0,
    fixed: 0,
    normal: 0,
    overtime: 0,
    fixedUnallocated: 0,
    normalUnallocated: 0,
    overtimeUnallocated: 0,
    approvedGross: 0,
    excludedGrossEarnings: 0,
    projects: [],
  });
}
export async function advanceCandidateWageChain(
  ctx: HrContext,
  session: string,
  token: string
) {
  key();
  const state = verify(token, ctx, session);
  if (state.pages >= 1000)
    throw new HrError('Project wage candidate exceeds capacity.', 409);
  const { result } = await readCandidateWagePage(
    ctx,
    {
      period: state.period,
      page: { after: state.after, limit: 1 },
      marker: state.marker,
      coverage: 'gross_v1',
      labels: 'snapshot_v1',
    },
    session
  );
  const page = result.page;
  if (
    result.currency !== 'SGD' ||
    result.coverage !== 'gross_v1' ||
    result.labels !== 'snapshot_v1' ||
    result.approvedGrossCents === undefined ||
    result.excludedGrossEarningsCents === undefined ||
    result.unallocatedTie !== 'first' ||
    !page ||
    (page.nextCursor !== null &&
      (page.payrollIds.length !== 1 || page.nextCursor !== page.payrollIds[0]))
  )
    throw new HrError('Project wage page is inconsistent.', 409);
  const projects = mergeCandidateProjects(
    state.projects,
    result.projects.map((project) => {
      if (!('timeLabels' in project) || !project.timeLabels)
        throw new HrError('Project time labels are inconsistent.', 409);
      return { ...project, timeLabels: project.timeLabels };
    })
  );
  const next: State = {
    ...state,
    pages: state.pages + 1,
    count: plus(state.count, result.payrollCount),
    fixed: plus(state.fixed, result.fixedCents),
    normal: plus(state.normal, result.normalCents),
    overtime: plus(state.overtime, result.overtimeCents),
    fixedUnallocated: plus(
      state.fixedUnallocated,
      result.fixedUnallocatedCents
    ),
    normalUnallocated: plus(
      state.normalUnallocated,
      result.normalUnallocatedCents
    ),
    overtimeUnallocated: plus(
      state.overtimeUnallocated,
      result.overtimeUnallocatedCents
    ),
    approvedGross: plus(state.approvedGross, result.approvedGrossCents),
    excludedGrossEarnings: plus(
      state.excludedGrossEarnings,
      result.excludedGrossEarningsCents
    ),
    projects,
  };
  // Validate every component before issuing a continuation or final result.
  const totals = candidateWageTotals(next);
  if (plus(totals.total, next.excludedGrossEarnings) !== next.approvedGross)
    throw new HrError(
      'Project wage candidate does not reconcile with approved earnings.',
      409
    );
  if (Date.now() >= state.expires) return invalid();
  if (page.nextCursor)
    return {
      complete: false as const,
      token: seal({ ...next, after: page.nextCursor }),
    };
  return {
    complete: true as const,
    partial: true as const,
    period: next.period,
    count: next.count,
    fixed: next.fixed,
    normal: next.normal,
    overtime: next.overtime,
    fixedUnallocated: next.fixedUnallocated,
    normalUnallocated: next.normalUnallocated,
    overtimeUnallocated: next.overtimeUnallocated,
    approvedGross: next.approvedGross,
    excludedGrossEarnings: next.excludedGrossEarnings,
    ...totals,
    currency: 'SGD' as const,
    unallocatedTie: 'first' as const,
    projects: next.projects,
  };
}
