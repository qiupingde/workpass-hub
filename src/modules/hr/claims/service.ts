import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import {
  claimAttachment,
  claimAudit,
  claimCategory,
  claimExpensePayment,
  claimLedger,
  claimOperation,
  claimOutbox,
  claimPaymentAllocation,
  claimPolicy,
  claimQuota,
  claimReceiptSignal,
  claimRequest,
  claimUpload,
  type ClaimRow,
} from '@/config/db/hr-claim-schema';
import { hrPerson } from '@/config/db/hr-core-schema';
import { claimToday } from '@/lib/hr-claim-date';

import type {
  ClaimAllocationProjection,
  ClaimCategoryProjection,
  ClaimConfigurationProjection,
} from './client-types';
import { claimTenantClock } from './clock';
import {
  parseClaimSnapshot,
  projectClaimText,
  publishClaimTexts,
  publishDirectName,
  snapshotFromPolicy,
  type ClaimTextOwner,
} from './configured-text';
import { claimReceiptReferencesOrUnknown } from './receipt-reference';
import {
  ClaimError,
  type Actor,
  type Authority,
  type Draft,
  type Policy,
  type Reservation,
} from './types';
import {
  calculate,
  draftSchema,
  id,
  policySchema,
  proratedLimit,
  version,
} from './validation';

const operationKey = id;
const identity = z.object({ companyId: id, userId: id }).strict();
const changed = z.object({ id, version, operationKey }).strict();
const reason = z.string().trim().min(1).max(500);
function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => JSON.stringify(k) + ':' + canonical(x))
        .join(',') +
      '}'
    );
  return JSON.stringify(v);
}
function digest(v: unknown) {
  return createHash('sha256').update(canonical(v)).digest('hex');
}
const where = (actor: Actor, table: any, requestId: string) =>
  and(eq(table.companyId, actor.companyId), eq(table.id, requestId));
const now = () => Date.now();
const keyId = (...bits: string[]) => digest(bits);
const receiptSignals = (a: Actor, d: Draft) =>
  d.receipts.map((r, receiptIndex) => ({
    receiptIndex,
    numberDigest: r.receiptNumber
      ? digest([
          a.companyId,
          r.merchant.trim().toLocaleLowerCase('en'),
          r.receiptNumber.trim().toLocaleLowerCase('en'),
        ])
      : null,
    amountDateDigest: digest([
      a.companyId,
      r.occurredOn,
      r.originalCurrency,
      r.originalCents,
    ]),
  }));
// An acknowledgment covers the specific evidence the employee reviewed.
// Reordering receipts or attachments does not change that evidence.
const duplicateEvidence = (a: Actor, d: Draft) =>
  digest(
    receiptSignals(a, d)
      .map((signal, index) => ({
        numberDigest: signal.numberDigest,
        amountDateDigest: signal.amountDateDigest,
        attachments: [...d.receipts[index].attachmentIds].sort(),
      }))
      .map(canonical)
      .sort()
  );

export class ClaimService {
  constructor(private readonly authority: Authority) {}
  private async row(a: Actor, rid: string): Promise<ClaimRow> {
    identity.parse(a);
    id.parse(rid);
    const [r] = await db()
      .select()
      .from(claimRequest)
      .where(where(a, claimRequest, rid));
    if (!r) throw new ClaimError('CLAIM_NOT_FOUND', 404);
    return r;
  }
  private async policy(a: Actor, pid: string): Promise<Policy> {
    return (await this.policySnapshot(a, pid)).definition;
  }
  private async policySnapshot(a: Actor, pid: string, legacyOnly = false) {
    const [p] = await db()
      .select()
      .from(claimPolicy)
      .where(where(a, claimPolicy, pid));
    if (!p) throw new ClaimError('POLICY_NOT_FOUND', 404);
    const storedDefinition = JSON.parse(p.definitionJson);
    const definition = policySchema.parse(storedDefinition);
    // Legacy compatibility retains stored bytes without normalization or language inference.
    if (
      !Object.prototype.hasOwnProperty.call(storedDefinition, 'nameText') &&
      typeof storedDefinition.name === 'string'
    )
      definition.name = storedDefinition.name;
    const owner: ClaimTextOwner = {
      companyId: a.companyId,
      categoryId: keyId(a.companyId, p.category),
      category: p.category,
      policyId: p.id,
      revision: p.revision,
    };
    return {
      definition,
      snapshot: snapshotFromPolicy(owner, definition, legacyOnly),
    };
  }
  private async requestDisplay(
    a: Actor,
    r: Pick<ClaimRow, 'policyId' | 'status' | 'displaySnapshotJson'>,
    locale: string | undefined,
    viewerEpoch: string
  ) {
    const { snapshot } = await this.policySnapshot(
      a,
      r.policyId,
      r.status !== 'draft' && !r.displaySnapshotJson
    );
    const frozen = r.displaySnapshotJson
      ? parseClaimSnapshot(JSON.parse(r.displaySnapshotJson), snapshot.owner)
      : snapshot;
    return projectClaimText(frozen, locale, viewerEpoch);
  }
  private async capability(
    a: Actor,
    permission: Parameters<Authority['authorize']>[1],
    personId?: string
  ) {
    try {
      await this.authority.authorize(a, permission, personId);
      return true;
    } catch (e) {
      if (e instanceof ClaimError && e.status === 403) return false;
      throw e;
    }
  }
  private async subjectAvailable(
    a: Actor,
    personId: string,
    expectedUserId?: string
  ) {
    try {
      const subject = await this.authority.subject(a, personId);
      return !expectedUserId || subject.userId === expectedUserId;
    } catch (e) {
      if (e instanceof ClaimError && [403, 404].includes(e.status))
        return false;
      throw e;
    }
  }
  private async owner(a: Actor, r: ClaimRow) {
    const own = r.applicantUserId === a.userId;
    if (!own && r.createdBy !== a.userId)
      throw new ClaimError('CLAIM_NOT_OWNED', 403);
    return this.authority.authorize(
      a,
      own ? 'claim.submit' : 'claim.proxy',
      r.personId
    );
  }
  private async readAccess(a: Actor, r: ClaimRow) {
    const owned = a.userId === r.applicantUserId || a.userId === r.createdBy;
    if (owned) {
      try {
        return { auth: await this.owner(a, r), ownerAuthorized: true, owned };
      } catch (error) {
        if (!(error instanceof ClaimError) || error.status !== 403) throw error;
      }
    }
    return {
      auth: await this.authority.authorize(a, 'claim.read', r.personId),
      ownerAuthorized: false,
      owned,
    };
  }
  private cas(a: Actor, r: ClaimRow) {
    return guard({
      table: claimRequest,
      column: 'id',
      where: where(a, claimRequest, r.id),
      require: and(
        eq(claimRequest.version, r.version),
        eq(claimRequest.status, r.status)
      )!,
      message: 'CLAIM_VERSION_CONFLICT',
    });
  }
  private async replay(a: Actor, key: string, fingerprint: string) {
    const [op] = await db()
      .select()
      .from(claimOperation)
      .where(
        and(
          eq(claimOperation.companyId, a.companyId),
          eq(claimOperation.actorUserId, a.userId),
          eq(claimOperation.operationKey, key)
        )
      );
    if (!op) return null;
    if (op.fingerprint !== fingerprint)
      throw new ClaimError('OPERATION_KEY_REUSED', 409);
    return JSON.parse(op.resultJson);
  }
  private async commit(
    a: Actor,
    action: string,
    key: string,
    input: unknown,
    rid: string,
    v: number,
    guards: AtomicStep[],
    build: (q: any) => AtomicStep[],
    why = '',
    extraResult: Record<string, unknown> = {}
  ) {
    const fingerprint = digest({ action, input });
    const old = await this.replay(a, key, fingerprint);
    if (old) return old;
    const result = { id: rid, version: v, ...extraResult };
    const timestamp = now();
    try {
      await atomic((q) => [
        ...guards,
        ...build(q),
        q.insert(claimOperation).values({
          id: randomUUID(),
          companyId: a.companyId,
          actorUserId: a.userId,
          operationKey: key,
          fingerprint,
          requestId: rid,
          resultJson: JSON.stringify(result),
          createdAt: timestamp,
        }),
        q.insert(claimAudit).values({
          id: randomUUID(),
          companyId: a.companyId,
          requestId: rid,
          actorUserId: a.userId,
          action,
          version: v,
          reason: why,
          createdAt: timestamp,
        }),
        ![
          'draft.create',
          'draft.edit',
          'draft.discard',
          'attachment.add',
          'attachment.remove',
          'attachment.discardUpload',
        ].includes(action) &&
          q.insert(claimOutbox).values({
            id: randomUUID(),
            companyId: a.companyId,
            requestId: rid,
            eventKey: `claim:${rid}:${v}:${action}`,
            kind: action,
            createdAt: timestamp,
          }),
      ]);
    } catch (e) {
      const recovered = await this.replay(a, key, fingerprint);
      if (recovered) return recovered;
      if (e instanceof AtomicGuardError && e.message === 'CLAIM_QUOTA_CORRUPT')
        throw new ClaimError('CLAIM_QUOTA_CORRUPT', 409);
      if (
        e instanceof AtomicGuardError &&
        e.message === 'CLAIM_DRAFT_INCONSISTENT'
      )
        throw new ClaimError('CLAIM_DRAFT_INCONSISTENT', 409);
      throw e;
    }
    return result;
  }
  async publishPolicy(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        category: id,
        expectedVersion: z.number().int().min(0),
        definition: policySchema,
        nameTranslations: z
          .partialRecord(
            z.enum(['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']),
            z.string().trim().min(1).max(100)
          )
          .optional(),
        textDrafts: z
          .object({
            name: z.unknown(),
            employeeInstructions: z.unknown().optional(),
          })
          .strict()
          .optional(),
        operationKey,
      })
      .strict()
      .parse(raw);
    const auth = await this.authority.authorize(a, 'claim.policy.manage');
    const categoryId = keyId(a.companyId, input.category);
    const [old] = await db()
      .select()
      .from(claimCategory)
      .where(where(a, claimCategory, categoryId));
    const fp = digest({ action: 'policy.publish', input });
    const replay = await this.replay(a, input.operationKey, fp);
    if (replay) return replay;
    if ((old?.version ?? 0) !== input.expectedVersion)
      throw new ClaimError('POLICY_VERSION_CONFLICT', 409);
    // Quota buckets persist across revisions and contain integer cents in one currency.
    // Currency changes require a separately configured category, never reinterpret old cents.
    if (
      old &&
      (await this.policy(a, old.policyId)).currency !==
        input.definition.currency
    )
      throw new ClaimError('CATEGORY_CURRENCY_IMMUTABLE', 409);
    const pid = keyId(categoryId, String(input.expectedVersion + 1));
    if (
      input.definition.nameText !== undefined ||
      input.definition.instructionsText !== undefined
    )
      throw new ClaimError('CONFIGURED_SNAPSHOT_SERVER_ONLY');
    const textOwner: ClaimTextOwner = {
      companyId: a.companyId,
      categoryId,
      category: input.category,
      policyId: pid,
      revision: input.expectedVersion + 1,
    };
    const textPublication = input.textDrafts
      ? await publishClaimTexts(
          this.authority,
          a,
          textOwner,
          {
            name: input.textDrafts.name,
            employeeInstructions: input.textDrafts.employeeInstructions,
          },
          input.definition.name
        )
      : {
          nameText: publishDirectName(
            textOwner,
            input.definition.name,
            input.nameTranslations || {}
          ),
          instructionsText: undefined,
          guards: [],
        };
    const publishedDefinition = {
      ...input.definition,
      nameText: textPublication.nameText,
      ...(textPublication.instructionsText
        ? { instructionsText: textPublication.instructionsText }
        : {}),
    };
    return this.commit(
      a,
      'policy.publish',
      input.operationKey,
      input,
      pid,
      input.expectedVersion + 1,
      [...auth.guards, ...textPublication.guards],
      (q) => [
        old &&
          guard({
            table: claimCategory,
            column: 'id',
            where: where(a, claimCategory, categoryId),
            require: eq(claimCategory.version, old.version),
            message: 'POLICY_VERSION_CONFLICT',
          }),
        q.insert(claimPolicy).values({
          id: pid,
          companyId: a.companyId,
          category: input.category,
          revision: input.expectedVersion + 1,
          definitionJson: JSON.stringify(publishedDefinition),
          createdBy: a.userId,
          createdAt: now(),
        }),
        old
          ? q
              .update(claimCategory)
              .set({ version: old.version + 1, policyId: pid })
              .where(where(a, claimCategory, categoryId))
          : q.insert(claimCategory).values({
              id: categoryId,
              companyId: a.companyId,
              category: input.category,
              version: 1,
              policyId: pid,
            }),
      ]
    );
  }
  async create(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        personId: id,
        category: id,
        draft: draftSchema,
        predecessorId: id.optional(),
        operationKey,
      })
      .strict()
      .parse(raw);
    const subject = await this.authority.subject(a, input.personId);
    const auth = await this.authority.authorize(
      a,
      subject.userId === a.userId ? 'claim.submit' : 'claim.proxy',
      input.personId
    );
    const existing = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'draft.create', input })
    );
    if (existing) return existing;
    const [category] = await db()
      .select()
      .from(claimCategory)
      .where(
        and(
          eq(claimCategory.companyId, a.companyId),
          eq(claimCategory.category, input.category)
        )
      );
    if (!category) throw new ClaimError('CATEGORY_NOT_FOUND', 404);
    const definition = await this.policy(a, category.policyId);
    const c = calculate(definition, input.draft, false);
    if (c.draft.receipts.some((x) => x.attachmentIds.length))
      throw new ClaimError('CREATE_DRAFT_BEFORE_ATTACHING');
    let predecessor: ClaimRow | undefined;
    if (input.predecessorId) {
      predecessor = await this.row(a, input.predecessorId);
      await this.owner(a, predecessor);
      if (
        predecessor.personId !== input.personId ||
        !['rejected', 'withdrawn'].includes(predecessor.status)
      )
        throw new ClaimError('REVISION_NOT_ALLOWED', 409);
    }
    const rid = keyId(a.companyId, a.userId, input.operationKey);
    return this.commit(
      a,
      'draft.create',
      input.operationKey,
      input,
      rid,
      1,
      [...auth.guards, ...subject.guards],
      (q) => [
        predecessor && this.cas(a, predecessor),
        guard({
          table: claimCategory,
          column: 'id',
          where: where(a, claimCategory, category.id),
          require: eq(claimCategory.version, category.version),
          message: 'POLICY_VERSION_CONFLICT',
        }),
        q.insert(claimRequest).values({
          id: rid,
          companyId: a.companyId,
          personId: input.personId,
          applicantUserId: subject.userId,
          createdBy: a.userId,
          policyId: category.policyId,
          category: input.category,
          version: 1,
          status: 'draft',
          draftJson: JSON.stringify(c.draft),
          amountCents: c.total,
          currency: definition.currency,
          bucketMonth: c.bucketMonth,
          predecessorId: input.predecessorId ?? null,
          createdAt: now(),
          updatedAt: now(),
        }),
      ]
    );
  }
  async edit(a: Actor, raw: unknown) {
    const input = changed.extend({ draft: draftSchema }).strict().parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'draft.edit', input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_EDITABLE', 409);
    const c = calculate(await this.policy(a, r.policyId), input.draft, false);
    await this.checkAttachments(a, r, c.draft);
    if (
      duplicateEvidence(a, JSON.parse(r.draftJson)) !==
      duplicateEvidence(a, c.draft)
    )
      delete c.draft.duplicateAcknowledgment;
    return this.commit(
      a,
      'draft.edit',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, this.cas(a, r)],
      (q) => [
        q
          .update(claimRequest)
          .set({
            draftJson: JSON.stringify(c.draft),
            amountCents: c.total,
            bucketMonth: c.bucketMonth,
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ]
    );
  }
  async refreshPolicy(a: Actor, raw: unknown) {
    const input = changed.parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'draft.policy.refresh', input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_EDITABLE', 409);
    const [category] = await db()
      .select()
      .from(claimCategory)
      .where(
        and(
          eq(claimCategory.companyId, a.companyId),
          eq(claimCategory.category, r.category)
        )
      );
    if (!category) throw new ClaimError('CATEGORY_NOT_FOUND', 404);
    const p = await this.policy(a, category.policyId);
    const c = calculate(p, JSON.parse(r.draftJson), false);
    return this.commit(
      a,
      'draft.policy.refresh',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, this.cas(a, r)],
      (q) => [
        guard({
          table: claimCategory,
          column: 'id',
          where: where(a, claimCategory, category.id),
          require: eq(claimCategory.version, category.version),
          message: 'POLICY_VERSION_CONFLICT',
        }),
        q
          .update(claimRequest)
          .set({
            policyId: category.policyId,
            amountCents: c.total,
            currency: p.currency,
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ]
    );
  }
  async addAttachment(a: Actor, raw: unknown) {
    const input = changed.extend({ uploadToken: id }).strict().parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'attachment.add', input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_EDITABLE', 409);
    const upload = await this.authority.attachment(a, input.uploadToken, r.id);
    if (
      !['application/pdf', 'image/jpeg', 'image/png'].includes(
        upload.mimeType
      ) ||
      upload.bytes <= 0 ||
      upload.bytes > 10_000_000 ||
      !/^[a-f0-9]{64}$/.test(upload.sha256)
    )
      throw new ClaimError('ATTACHMENT_INVALID');
    const attachments = await db()
      .select()
      .from(claimAttachment)
      .where(
        and(
          eq(claimAttachment.companyId, a.companyId),
          eq(claimAttachment.requestId, r.id),
          eq(claimAttachment.state, 'active')
        )
      );
    if (
      attachments.length >= 10 ||
      attachments.reduce((n: any, x: any) => n + x.bytes, 0) + upload.bytes >
        30_000_000
    )
      throw new ClaimError('ATTACHMENT_LIMIT');
    const attachmentId = keyId(r.id, input.operationKey);
    const result = await this.commit(
      a,
      'attachment.add',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, ...upload.guards, this.cas(a, r)],
      (q) => [
        q.insert(claimAttachment).values({
          id: attachmentId,
          companyId: a.companyId,
          requestId: r.id,
          ownerUserId: a.userId,
          storageKey: upload.storageKey,
          sha256: upload.sha256,
          mimeType: upload.mimeType,
          bytes: upload.bytes,
          state: 'active',
          createdAt: now(),
        }),
        q
          .update(claimRequest)
          .set({ version: r.version + 1, updatedAt: now() })
          .where(where(a, claimRequest, r.id)),
      ],
      '',
      { attachmentId }
    );
    return result;
  }
  /** Record an unassociated upload as discarded without deleting its encrypted
   * object or its upload/idempotency record. The reference prevents recovery
   * and preserves an auditable path to future retention cleanup. */
  async discardUpload(a: Actor, raw: unknown) {
    const input = changed.extend({ uploadToken: id }).strict().parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const action = 'attachment.discardUpload';
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action, input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_EDITABLE', 409);
    // The authority guards ownership, exact upload metadata and absence of an
    // attachment reference within the same atomic commit as the insertion.
    const upload = await this.authority.attachment(a, input.uploadToken, r.id);
    const attachmentId = keyId(r.id, input.operationKey);
    return this.commit(
      a,
      action,
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, ...upload.guards, this.cas(a, r)],
      (q) => [
        q.insert(claimAttachment).values({
          id: attachmentId,
          companyId: a.companyId,
          requestId: r.id,
          ownerUserId: a.userId,
          storageKey: upload.storageKey,
          sha256: upload.sha256,
          mimeType: upload.mimeType,
          bytes: upload.bytes,
          state: 'removed',
          createdAt: now(),
        }),
        q
          .update(claimRequest)
          .set({ version: r.version + 1, updatedAt: now() })
          .where(where(a, claimRequest, r.id)),
      ]
    );
  }
  async removeAttachment(a: Actor, raw: unknown) {
    const input = changed.extend({ attachmentId: id }).strict().parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'attachment.remove', input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_EDITABLE', 409);
    if (
      (JSON.parse(r.draftJson) as Draft).receipts.some((x) =>
        x.attachmentIds.includes(input.attachmentId)
      )
    )
      throw new ClaimError('ATTACHMENT_IN_USE');
    const [file] = await db()
      .select()
      .from(claimAttachment)
      .where(where(a, claimAttachment, input.attachmentId));
    if (!file || file.requestId !== r.id || file.state !== 'active')
      throw new ClaimError('ATTACHMENT_NOT_AUTHORIZED', 403);
    return this.commit(
      a,
      'attachment.remove',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, this.cas(a, r)],
      (q) => [
        q
          .update(claimAttachment)
          .set({ state: 'removed' })
          .where(where(a, claimAttachment, file.id)),
        q
          .update(claimRequest)
          .set({ version: r.version + 1, updatedAt: now() })
          .where(where(a, claimRequest, r.id)),
      ]
    );
  }
  async attachmentForDownload(a: Actor, rid: string, attachmentId: string) {
    const r = await this.row(a, rid);
    await this.readAccess(a, r);
    const [file] = await db()
      .select()
      .from(claimAttachment)
      .where(
        and(
          where(a, claimAttachment, id.parse(attachmentId)),
          eq(claimAttachment.requestId, r.id),
          eq(claimAttachment.state, 'active')
        )
      );
    if (!file) throw new ClaimError('ATTACHMENT_NOT_FOUND', 404);
    // This return value is for the private streaming endpoint only, never the JSON DTO.
    return {
      storageKey: file.storageKey,
      sha256: file.sha256,
      mimeType: file.mimeType,
      bytes: file.bytes,
    };
  }
  private async checkAttachments(a: Actor, r: ClaimRow, d: Draft) {
    const ids = [...new Set(d.receipts.flatMap((x) => x.attachmentIds))];
    const rows = ids.length
      ? await db()
          .select()
          .from(claimAttachment)
          .where(
            and(
              eq(claimAttachment.companyId, a.companyId),
              eq(claimAttachment.requestId, r.id),
              eq(claimAttachment.state, 'active'),
              inArray(claimAttachment.id, ids)
            )
          )
      : [];
    if (rows.length !== ids.length)
      throw new ClaimError('ATTACHMENT_NOT_AUTHORIZED', 403);
    if (new Set(rows.map((row: any) => row.sha256)).size !== rows.length)
      throw new ClaimError('RECEIPT_ATTACHMENT_DUPLICATE');
    return rows;
  }
  async duplicateSignals(a: Actor, rid: string) {
    const r = await this.row(a, rid);
    await this.owner(a, r);
    const d: Draft = JSON.parse(r.draftJson);
    const attachments = await this.checkAttachments(a, r, d);
    const signals: string[] = [];
    for (const file of attachments) {
      const [found] = await db()
        .select({ id: claimAttachment.id })
        .from(claimAttachment)
        .innerJoin(claimRequest, eq(claimAttachment.requestId, claimRequest.id))
        .where(
          and(
            eq(claimAttachment.companyId, a.companyId),
            eq(claimAttachment.sha256, file.sha256),
            eq(claimAttachment.state, 'active'),
            claimReceiptReferencesOrUnknown(
              sql`${claimRequest.draftJson}`,
              sql`${claimAttachment.id}`
            ),
            sql`${claimAttachment.requestId}<>${r.id}`,
            inArray(claimRequest.status, [
              'submitted',
              'approved',
              'partially_paid',
              'paid',
            ])
          )
        )
        .limit(1);
      if (found) signals.push(file.id);
    }
    const receiptIndices: number[] = [];
    for (const receipt of receiptSignals(a, d)) {
      const [found] = await db()
        .select({ id: claimReceiptSignal.id })
        .from(claimReceiptSignal)
        .innerJoin(
          claimRequest,
          eq(claimReceiptSignal.requestId, claimRequest.id)
        )
        .where(
          and(
            eq(claimReceiptSignal.companyId, a.companyId),
            sql`${claimReceiptSignal.requestId}<>${r.id}`,
            inArray(claimRequest.status, [
              'submitted',
              'approved',
              'partially_paid',
              'paid',
            ]),
            sql`(${claimReceiptSignal.numberDigest}=${receipt.numberDigest} or ${claimReceiptSignal.amountDateDigest}=${receipt.amountDateDigest})`
          )
        )
        .limit(1);
      if (found) receiptIndices.push(receipt.receiptIndex);
    }
    return {
      attachmentIds: [...new Set(signals)],
      receiptIndices,
      hasPossibleDuplicate: signals.length > 0 || receiptIndices.length > 0,
    };
  }
  async submit(a: Actor, raw: unknown) {
    const input = changed.parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const subject = await this.authority.subject(a, r.personId);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'claim.submit', input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_SUBMITTABLE', 409);
    if (subject.userId !== r.applicantUserId)
      throw new ClaimError('CLAIM_APPLICANT_CHANGED', 409);
    const [category] = await db()
      .select()
      .from(claimCategory)
      .where(
        and(
          eq(claimCategory.companyId, a.companyId),
          eq(claimCategory.category, r.category)
        )
      );
    if (!category || category.policyId !== r.policyId)
      throw new ClaimError('POLICY_UPDATED_REVIEW_REQUIRED', 409);
    const p = await this.policy(a, r.policyId);
    const c = calculate(p, JSON.parse(r.draftJson));
    // The saved amount is later used for payment; reservations use the newly
    // calculated amount. Never submit if those two records disagree.
    if (
      c.total !== r.amountCents ||
      c.bucketMonth !== r.bucketMonth ||
      p.currency !== r.currency
    )
      throw new ClaimError('CLAIM_DRAFT_INCONSISTENT', 409);
    const { snapshot: submissionText } = await this.policySnapshot(
      a,
      r.policyId
    );
    const attachments = await this.checkAttachments(a, r, c.draft);
    const ocrGuards: AtomicStep[] = [];
    for (const receipt of c.draft.receipts)
      if (receipt.entryMode === 'ocr_confirmed')
        ocrGuards.push(
          ...(await this.authority.ocrSuggestion(
            a,
            r.id,
            receipt.ocrSuggestionId!,
            receipt.attachmentIds
          ))
        );
    if (
      c.dates.some(
        (d) =>
          d < subject.eligibleFrom ||
          (subject.eligibleTo && d > subject.eligibleTo)
      )
    )
      throw new ClaimError('OUTSIDE_ELIGIBILITY');
    const duplicate = await this.duplicateSignals(a, r.id);
    if (duplicate.hasPossibleDuplicate && !c.draft.duplicateAcknowledgment)
      throw new ClaimError('DUPLICATE_ACKNOWLEDGMENT_REQUIRED');
    const reservations: Reservation[] = [];
    for (const [bucket, limit] of [
      [c.bucketMonth, p.monthly],
      [c.bucketMonth.slice(0, 4), p.yearly],
    ] as const) {
      if (limit.mode === 'unset')
        throw new ClaimError('POLICY_LIMIT_UNCONFIGURED');
      const limitCents =
        limit.mode === 'unlimited'
          ? null
          : p.prorate
            ? proratedLimit(
                limit.cents,
                bucket,
                subject.eligibleFrom,
                subject.eligibleTo
              )
            : limit.cents;
      reservations.push({
        quotaId: keyId(a.companyId, r.personId, r.category, bucket),
        bucket,
        amountCents: c.total,
        limitCents,
      });
    }
    return this.commit(
      a,
      'claim.submit',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, ...subject.guards, ...ocrGuards, this.cas(a, r)],
      (q) => [
        guard({
          table: claimRequest,
          column: 'amountCents',
          where: where(a, claimRequest, r.id),
          require: and(
            eq(claimRequest.amountCents, r.amountCents),
            eq(claimRequest.currency, r.currency),
            eq(claimRequest.bucketMonth, r.bucketMonth),
            eq(claimRequest.draftJson, r.draftJson),
            eq(claimRequest.policyId, r.policyId)
          )!,
          message: 'CLAIM_DRAFT_INCONSISTENT',
        }),
        guard({
          table: claimCategory,
          column: 'id',
          where: where(a, claimCategory, category.id),
          require: eq(claimCategory.version, category.version),
          message: 'POLICY_VERSION_CONFLICT',
        }),
        ...attachments.map((f: any) =>
          guard({
            table: claimAttachment,
            column: 'id',
            where: where(a, claimAttachment, f.id),
            require: and(
              eq(claimAttachment.state, 'active'),
              eq(claimAttachment.requestId, r.id)
            )!,
            message: 'ATTACHMENT_CHANGED',
          })
        ),
        ...(!c.draft.duplicateAcknowledgment
          ? attachments.map((f: any) =>
              guard({
                table: claimRequest,
                column: 'draftJson',
                where: where(a, claimRequest, r.id),
                require: sql`not exists(select 1 from ${claimAttachment} duplicate_attachment join ${claimRequest} duplicate_request on duplicate_request.id=duplicate_attachment.request_id where duplicate_attachment.company_id=${a.companyId} and duplicate_attachment.request_id<>${r.id} and duplicate_attachment.sha256=${f.sha256} and duplicate_attachment.state='active' and ${claimReceiptReferencesOrUnknown(sql.raw('duplicate_request.draft_json'), sql.raw('duplicate_attachment.id'))} and duplicate_request.status in ('submitted','approved','partially_paid','paid'))`,
                message: 'DUPLICATE_ACKNOWLEDGMENT_REQUIRED',
              })
            )
          : []),
        ...receiptSignals(a, c.draft).flatMap((s) => [
          !c.draft.duplicateAcknowledgment &&
            guard({
              table: claimRequest,
              column: 'draftJson',
              where: where(a, claimRequest, r.id),
              require: sql`not exists(select 1 from ${claimReceiptSignal} join ${claimRequest} duplicate_request on duplicate_request.id=${claimReceiptSignal.requestId} where ${claimReceiptSignal.companyId}=${a.companyId} and ${claimReceiptSignal.requestId}<>${r.id} and duplicate_request.status in ('submitted','approved','partially_paid','paid') and (${claimReceiptSignal.numberDigest}=${s.numberDigest} or ${claimReceiptSignal.amountDateDigest}=${s.amountDateDigest}))`,
              message: 'DUPLICATE_ACKNOWLEDGMENT_REQUIRED',
            }),
          q.insert(claimReceiptSignal).values({
            id: randomUUID(),
            companyId: a.companyId,
            requestId: r.id,
            ...s,
          }),
        ]),
        ...reservations.flatMap((x) => [
          q
            .insert(claimQuota)
            .values({
              id: x.quotaId,
              companyId: a.companyId,
              personId: r.personId,
              category: r.category,
              bucket: x.bucket,
            })
            .onConflictDoNothing(),
          q
            .update(claimQuota)
            .set({
              reservedCents: sql`${claimQuota.reservedCents}+${x.amountCents}`,
            })
            .where(where(a, claimQuota, x.quotaId)),
          x.limitCents !== null &&
            guard({
              table: claimQuota,
              column: 'id',
              where: where(a, claimQuota, x.quotaId),
              require: sql`${claimQuota.reservedCents}+${claimQuota.spentCents}<=${x.limitCents}`,
              message: 'QUOTA_EXCEEDED',
            }),
          q.insert(claimLedger).values({
            id: randomUUID(),
            companyId: a.companyId,
            requestId: r.id,
            quotaId: x.quotaId,
            action: 'reserve',
            reservedDelta: x.amountCents,
            spentDelta: 0,
            createdAt: now(),
          }),
        ]),
        q
          .update(claimRequest)
          .set({
            status: 'submitted',
            displaySnapshotJson: JSON.stringify(submissionText),
            version: r.version + 1,
            reservationJson: JSON.stringify(reservations),
            submittedAt: now(),
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ]
    );
  }
  /** A submitted claim must still be backed by its own two quota rows and
   * ledger entries. Missing rows must not silently turn an update into a no-op. */
  private quotaProof(a: Actor, r: ClaimRow, phase: 'reserved' | 'consumed') {
    const item = z
      .object({
        quotaId: id,
        bucket: z.string(),
        amountCents: z.number().int().positive().max(1_000_000_000),
        limitCents: z
          .number()
          .int()
          .nonnegative()
          .max(1_000_000_000)
          .nullable(),
      })
      .strict();
    let parsed: z.infer<typeof item>[];
    try {
      parsed = z.array(item).length(2).parse(JSON.parse(r.reservationJson));
    } catch {
      throw new ClaimError('CLAIM_QUOTA_CORRUPT', 409);
    }
    const month = r.bucketMonth;
    if (!/^(20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month))
      throw new ClaimError('CLAIM_QUOTA_CORRUPT', 409);
    const expected = [month, month.slice(0, 4)];
    if (
      new Set(parsed.map((x) => x.bucket)).size !== 2 ||
      parsed.some(
        (x) =>
          !expected.includes(x.bucket) ||
          x.amountCents !== r.amountCents ||
          x.quotaId !== keyId(a.companyId, r.personId, r.category, x.bucket)
      )
    )
      throw new ClaimError('CLAIM_QUOTA_CORRUPT', 409);
    const proof = parsed.map(
      (x) => sql`exists(select 1 from ${claimQuota} quota_proof
      where quota_proof.id=${x.quotaId} and quota_proof.company_id=${a.companyId}
        and quota_proof.person_id=${r.personId} and quota_proof.category=${r.category}
        and quota_proof.bucket=${x.bucket}
        and ${phase === 'reserved' ? sql`quota_proof.reserved_cents>=${x.amountCents}` : sql`quota_proof.spent_cents>=${x.amountCents}`})
      and exists(select 1 from ${claimLedger} reserve_proof
        where reserve_proof.company_id=${a.companyId} and reserve_proof.request_id=${r.id}
          and reserve_proof.quota_id=${x.quotaId} and reserve_proof.action='reserve'
          and reserve_proof.reserved_delta=${x.amountCents} and reserve_proof.spent_delta=0)
      and not exists(select 1 from ${claimLedger} terminal_proof
        where terminal_proof.company_id=${a.companyId} and terminal_proof.request_id=${r.id}
          and terminal_proof.quota_id=${x.quotaId}
          and ${phase === 'reserved' ? sql`terminal_proof.action in ('consume','release','reverse_consumption')` : sql`terminal_proof.action in ('release','reverse_consumption')`})
      ${
        phase === 'consumed'
          ? sql`and exists(select 1 from ${claimLedger} consume_proof
        where consume_proof.company_id=${a.companyId} and consume_proof.request_id=${r.id}
          and consume_proof.quota_id=${x.quotaId} and consume_proof.action='consume'
          and consume_proof.reserved_delta=${-x.amountCents} and consume_proof.spent_delta=${x.amountCents})`
          : sql``
      }`
    );
    return {
      reservations: parsed,
      guard: guard({
        table: claimRequest,
        column: 'reservationJson',
        where: where(a, claimRequest, r.id),
        require: and(
          eq(claimRequest.reservationJson, r.reservationJson),
          ...proof
        )!,
        message: 'CLAIM_QUOTA_CORRUPT',
      }),
    };
  }
  async decide(a: Actor, raw: unknown) {
    const input = changed
      .extend({ decision: z.enum(['approve', 'reject', 'withdraw']), reason })
      .strict()
      .parse(raw);
    const r = await this.row(a, input.id);
    const auth =
      input.decision === 'withdraw'
        ? await this.owner(a, r)
        : await this.authority.authorize(a, 'claim.review', r.personId);
    if (
      input.decision !== 'withdraw' &&
      (a.userId === r.applicantUserId || a.userId === r.createdBy)
    )
      throw new ClaimError('INDEPENDENT_REVIEW_REQUIRED', 403);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: `claim.${input.decision}`, input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'submitted')
      throw new ClaimError('CLAIM_NOT_REVIEWABLE', 409);
    const subjectGuards =
      input.decision === 'approve'
        ? (await this.authority.subject(a, r.personId)).guards
        : [];
    const quota = this.quotaProof(a, r, 'reserved');
    const reservations = quota.reservations;
    const approve = input.decision === 'approve';
    return this.commit(
      a,
      `claim.${input.decision}`,
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, ...subjectGuards, this.cas(a, r), quota.guard],
      (q) => [
        ...reservations.flatMap((x) => [
          q
            .update(claimQuota)
            .set({
              reservedCents: sql`${claimQuota.reservedCents}-${x.amountCents}`,
              spentCents: sql`${claimQuota.spentCents}+${approve ? x.amountCents : 0}`,
            })
            .where(where(a, claimQuota, x.quotaId)),
          q.insert(claimLedger).values({
            id: randomUUID(),
            companyId: a.companyId,
            requestId: r.id,
            quotaId: x.quotaId,
            action: approve ? 'consume' : 'release',
            reservedDelta: -x.amountCents,
            spentDelta: approve ? x.amountCents : 0,
            createdAt: now(),
          }),
        ]),
        q
          .update(claimRequest)
          .set({
            status: approve
              ? 'approved'
              : input.decision === 'reject'
                ? 'rejected'
                : 'withdrawn',
            reason: input.reason,
            reviewedBy: a.userId,
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ],
      input.reason
    );
  }
  /** Withdraw an unsubmitted draft without creating or releasing quota. */
  async discardDraft(a: Actor, raw: unknown) {
    const input = changed.extend({ reason }).strict().parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.owner(a, r);
    const action = 'draft.discard';
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action, input })
    );
    if (replay) return replay;
    if (r.version !== input.version || r.status !== 'draft')
      throw new ClaimError('CLAIM_NOT_EDITABLE', 409);
    const { snapshot } = await this.policySnapshot(a, r.policyId);
    return this.commit(
      a,
      action,
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [
        ...auth.guards,
        this.cas(a, r),
        guard({
          table: claimRequest,
          column: 'id',
          where: where(a, claimRequest, r.id),
          require: sql`${claimRequest.reservationJson}='[]' and ${claimRequest.paidCents}=0 and ${claimRequest.allocatedCents}=0 and not exists(select 1 from ${claimLedger} l where l.company_id=${a.companyId} and l.request_id=${r.id}) and not exists(select 1 from ${claimPaymentAllocation} p where p.company_id=${a.companyId} and p.request_id=${r.id}) and not exists(select 1 from ${claimUpload} u where u.company_id=${a.companyId} and u.request_id=${r.id} and not exists(select 1 from ${claimAttachment} f where f.company_id=${a.companyId} and f.storage_key=u.storage_key))`,
          message: 'CLAIM_DRAFT_INCONSISTENT',
        }),
      ],
      (q) => [
        q
          .update(claimRequest)
          .set({
            status: 'withdrawn',
            displaySnapshotJson: JSON.stringify(snapshot),
            reason: input.reason,
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ],
      input.reason
    );
  }
  async voidUnpaidApproval(a: Actor, raw: unknown) {
    const input = changed.extend({ reason }).strict().parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.authority.authorize(a, 'claim.review', r.personId);
    if (a.userId === r.applicantUserId || a.userId === r.createdBy)
      throw new ClaimError('INDEPENDENT_REVIEW_REQUIRED', 403);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'claim.approval.void', input })
    );
    if (replay) return replay;
    if (
      r.version !== input.version ||
      r.status !== 'approved' ||
      r.paidCents ||
      r.allocatedCents
    )
      throw new ClaimError('APPROVAL_VOID_NOT_ALLOWED', 409);
    const quota = this.quotaProof(a, r, 'consumed');
    const reservations = quota.reservations;
    return this.commit(
      a,
      'claim.approval.void',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [...auth.guards, this.cas(a, r), quota.guard],
      (q) => [
        ...reservations.flatMap((x) => [
          q
            .update(claimQuota)
            .set({ spentCents: sql`${claimQuota.spentCents}-${x.amountCents}` })
            .where(where(a, claimQuota, x.quotaId)),
          q.insert(claimLedger).values({
            id: randomUUID(),
            companyId: a.companyId,
            requestId: r.id,
            quotaId: x.quotaId,
            action: 'reverse_consumption',
            reservedDelta: 0,
            spentDelta: -x.amountCents,
            createdAt: now(),
          }),
        ]),
        q
          .update(claimRequest)
          .set({
            status: 'withdrawn',
            reason: input.reason,
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ],
      input.reason
    );
  }
  async detail(a: Actor, rid: string, locale?: string) {
    const r = await this.row(a, rid);
    const { auth, owned, ownerAuthorized } = await this.readAccess(a, r);
    const [person] = await db()
      .select({ name: hrPerson.fullName })
      .from(hrPerson)
      .where(
        and(eq(hrPerson.companyId, a.companyId), eq(hrPerson.id, r.personId))
      )
      .limit(1);
    const attachments = await db()
      .select({
        id: claimAttachment.id,
        mimeType: claimAttachment.mimeType,
        bytes: claimAttachment.bytes,
        state: claimAttachment.state,
      })
      .from(claimAttachment)
      .where(
        and(
          eq(claimAttachment.companyId, a.companyId),
          eq(claimAttachment.requestId, r.id)
        )
      );
    const history = await db()
      .select()
      .from(claimAudit)
      .where(
        and(
          eq(claimAudit.companyId, a.companyId),
          eq(claimAudit.requestId, r.id)
        )
      )
      .orderBy(desc(claimAudit.version));
    const mayReview =
      !owned && (await this.capability(a, 'claim.review', r.personId));
    const mayReadEvidence = await this.capability(a, 'claim.read', r.personId);
    const [category] = await db()
      .select()
      .from(claimCategory)
      .where(
        and(
          eq(claimCategory.companyId, a.companyId),
          eq(claimCategory.category, r.category)
        )
      );
    const allocations = await db()
      .select({
        id: claimPaymentAllocation.id,
        sourceKind: claimPaymentAllocation.sourceKind,
        sourceId: claimPaymentAllocation.sourceId,
        sourceVersion: claimPaymentAllocation.sourceVersion,
        amountCents: claimPaymentAllocation.amountCents,
        currency: claimPaymentAllocation.currency,
        state: claimPaymentAllocation.state,
        evidenceId: claimPaymentAllocation.evidenceId,
        version: claimPaymentAllocation.version,
      })
      .from(claimPaymentAllocation)
      .where(
        and(
          eq(claimPaymentAllocation.companyId, a.companyId),
          eq(claimPaymentAllocation.requestId, r.id)
        )
      );
    return {
      ...r,
      personName: person?.name ?? '',
      draft: JSON.parse(r.draftJson),
      draftJson: undefined,
      reservationJson: undefined,
      displaySnapshotJson: undefined,
      display: await this.requestDisplay(a, r, locale, auth.viewerEpoch),
      capabilities: {
        edit: ownerAuthorized && r.status === 'draft',
        discardDraft: ownerAuthorized && r.status === 'draft',
        discardUpload: ownerAuthorized && r.status === 'draft',
        submit:
          ownerAuthorized &&
          r.status === 'draft' &&
          category?.policyId === r.policyId &&
          (await this.subjectAvailable(a, r.personId, r.applicantUserId)),
        withdraw: ownerAuthorized && r.status === 'submitted',
        review: mayReview && r.status === 'submitted',
        refreshPolicy:
          ownerAuthorized &&
          r.status === 'draft' &&
          category?.policyId !== r.policyId,
      },
      allocations: allocations.map(
        (item: any): ClaimAllocationProjection => ({
          ...item,
          evidenceAvailable: !!item.evidenceId,
          evidenceId: mayReadEvidence ? item.evidenceId : null,
        })
      ),
      attachments,
      history,
    };
  }
  async list(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        view: z.enum(['own', 'review', 'finance']),
        limit: z.number().int().min(1).max(100).default(30),
        locale: z.string().min(1).max(64).optional(),
      })
      .strict()
      .parse(raw);
    const access = await this.authority.authorize(
      a,
      input.view === 'own'
        ? 'claim.submit'
        : input.view === 'finance'
          ? 'claim.pay'
          : 'claim.read'
    );
    const financeRead =
      input.view === 'finance'
        ? await this.authority.authorize(a, 'claim.read')
        : null;
    const financeGuards = financeRead
      ? [...access.guards, ...financeRead.guards]
      : [];
    const financePeople = new Set<string>();
    const rows = await db()
      .select({
        id: claimRequest.id,
        personId: claimRequest.personId,
        personName: hrPerson.fullName,
        applicantUserId: claimRequest.applicantUserId,
        createdBy: claimRequest.createdBy,
        status: claimRequest.status,
        version: claimRequest.version,
        amountCents: claimRequest.amountCents,
        currency: claimRequest.currency,
        createdAt: claimRequest.createdAt,
        policyId: claimRequest.policyId,
        displaySnapshotJson: claimRequest.displaySnapshotJson,
      })
      .from(claimRequest)
      .leftJoin(
        hrPerson,
        and(
          eq(hrPerson.companyId, claimRequest.companyId),
          eq(hrPerson.id, claimRequest.personId)
        )
      )
      .where(
        and(
          eq(claimRequest.companyId, a.companyId),
          input.view === 'own'
            ? eq(claimRequest.applicantUserId, a.userId)
            : input.view === 'finance'
              ? inArray(claimRequest.status, [
                  'approved',
                  'partially_paid',
                  'paid',
                ])
              : eq(claimRequest.status, 'submitted')
        )
      )
      .orderBy(desc(claimRequest.createdAt))
      .limit(input.limit);
    // Organization scope is checked per subject; unauthorized rows never leave this boundary.
    const allowed = [];
    for (const row of rows) {
      try {
        const auth = await this.authority.authorize(
          a,
          input.view === 'own'
            ? 'claim.submit'
            : input.view === 'finance'
              ? 'claim.pay'
              : 'claim.read',
          row.personId
        );
        if (financeRead && !financePeople.has(row.personId)) {
          const read = await this.authority.authorize(
            a,
            'claim.read',
            row.personId
          );
          financeGuards.push(...auth.guards, ...read.guards);
          financePeople.add(row.personId);
        }
        allowed.push({
          ...row,
          displaySnapshotJson: undefined,
          display: await this.requestDisplay(
            a,
            row,
            input.locale,
            auth.viewerEpoch
          ),
        });
      } catch (e) {
        if (!(e instanceof ClaimError) || e.status !== 403) throw e;
      }
    }
    if (financeRead) {
      await atomic(() => financeGuards);
      await this.authority.authorize(a, 'claim.pay');
      await this.authority.authorize(a, 'claim.read');
    }
    return allowed;
  }
  /** Page only records inside the current server-derived reviewer scope. */
  async pendingPage(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        cursor: z
          .object({ createdAt: z.number().int().nonnegative().safe(), id })
          .strict()
          .optional(),
        locale: z.string().min(1).max(64).optional(),
      })
      .strict()
      .parse(raw);
    if (!this.authority.pendingScope)
      throw new ClaimError('PERMISSION_DENIED', 403);
    const scope = await this.authority.pendingScope(a);
    const rows = await db()
      .select({
        id: claimRequest.id,
        personId: claimRequest.personId,
        personName: hrPerson.fullName,
        hasPossibleDuplicate: sql`case when json_valid(${claimRequest.draftJson}) then json_extract(${claimRequest.draftJson}, '$.duplicateAcknowledgment') is not null else 0 end`.mapWith(Boolean),
        applicantUserId: claimRequest.applicantUserId,
        createdBy: claimRequest.createdBy,
        status: claimRequest.status,
        version: claimRequest.version,
        amountCents: claimRequest.amountCents,
        currency: claimRequest.currency,
        createdAt: claimRequest.createdAt,
        policyId: claimRequest.policyId,
        displaySnapshotJson: claimRequest.displaySnapshotJson,
      })
      .from(claimRequest)
      .leftJoin(
        hrPerson,
        and(
          eq(hrPerson.companyId, claimRequest.companyId),
          eq(hrPerson.id, claimRequest.personId)
        )
      )
      .where(
        and(
          eq(claimRequest.companyId, a.companyId),
          eq(claimRequest.status, 'submitted'),
          scope.filter,
          input.cursor
            ? sql`(${claimRequest.createdAt}<${input.cursor.createdAt} or (${claimRequest.createdAt}=${input.cursor.createdAt} and ${claimRequest.id}<${input.cursor.id}))`
            : undefined
        )
      )
      .orderBy(desc(claimRequest.createdAt), desc(claimRequest.id))
      .limit(21);
    const page = rows.slice(0, 20);
    const guards = [...scope.guards];
    for (const personId of new Set<string>(
      rows.map((row: any) => row.personId)
    )) {
      const access = await this.authority.authorize(a, 'claim.read', personId);
      guards.push(...access.guards);
    }
    const items = await Promise.all(
      page.map(async (row: any) => ({
        ...row,
        displaySnapshotJson: undefined,
        display: await this.requestDisplay(
          a,
          row,
          input.locale,
          scope.viewerEpoch
        ),
      }))
    );
    await atomic(() => guards);
    await this.authority.authorize(a, 'claim.read');
    const last = page.at(-1);
    return {
      companyId: a.companyId,
      items,
      nextCursor:
        rows.length > 20 && last
          ? { createdAt: last.createdAt, id: last.id }
          : null,
    };
  }
  /** Page the authenticated member's own claims without exposing prior employee bindings. */
  async ownPage(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        cursor: z
          .object({ createdAt: z.number().int().nonnegative().safe(), id })
          .strict()
          .optional(),
        locale: z.string().min(1).max(64).optional(),
      })
      .strict()
      .parse(raw);
    const access = await this.authority.authorize(a, 'claim.submit');
    if (!access.personId) throw new ClaimError('PERMISSION_DENIED', 403);
    const person = await this.authority.authorize(
      a,
      'claim.submit',
      access.personId
    );
    const rows = await db()
      .select({
        id: claimRequest.id,
        personId: claimRequest.personId,
        personName: hrPerson.fullName,
        applicantUserId: claimRequest.applicantUserId,
        createdBy: claimRequest.createdBy,
        status: claimRequest.status,
        version: claimRequest.version,
        amountCents: claimRequest.amountCents,
        currency: claimRequest.currency,
        createdAt: claimRequest.createdAt,
        policyId: claimRequest.policyId,
        displaySnapshotJson: claimRequest.displaySnapshotJson,
      })
      .from(claimRequest)
      .leftJoin(
        hrPerson,
        and(
          eq(hrPerson.companyId, claimRequest.companyId),
          eq(hrPerson.id, claimRequest.personId)
        )
      )
      .where(
        and(
          eq(claimRequest.companyId, a.companyId),
          eq(claimRequest.applicantUserId, a.userId),
          eq(claimRequest.personId, access.personId),
          input.cursor
            ? sql`(${claimRequest.createdAt}<${input.cursor.createdAt} or (${claimRequest.createdAt}=${input.cursor.createdAt} and ${claimRequest.id}<${input.cursor.id}))`
            : undefined
        )
      )
      .orderBy(desc(claimRequest.createdAt), desc(claimRequest.id))
      .limit(21);
    const page = rows.slice(0, 20);
    const items = await Promise.all(
      page.map(async (row: any) => ({
        ...row,
        displaySnapshotJson: undefined,
        display: await this.requestDisplay(
          a,
          row,
          input.locale,
          access.viewerEpoch
        ),
      }))
    );
    await atomic(() => [...access.guards, ...person.guards]);
    await this.authority.authorize(a, 'claim.submit', access.personId);
    const last = page.at(-1);
    return {
      companyId: a.companyId,
      personId: access.personId,
      items,
      nextCursor:
        rows.length > 20 && last
          ? { createdAt: last.createdAt, id: last.id }
          : null,
    };
  }
  /** Financial history is visible only to the existing payment and read roles. */
  async financePage(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        cursor: z
          .object({ createdAt: z.number().int().nonnegative().safe(), id })
          .strict()
          .optional(),
        locale: z.string().min(1).max(64).optional(),
      })
      .strict()
      .parse(raw);
    const payment = await this.authority.authorize(a, 'claim.pay');
    const read = await this.authority.authorize(a, 'claim.read');
    const rows = await db()
      .select({
        id: claimRequest.id,
        personId: claimRequest.personId,
        personName: hrPerson.fullName,
        applicantUserId: claimRequest.applicantUserId,
        createdBy: claimRequest.createdBy,
        status: claimRequest.status,
        version: claimRequest.version,
        amountCents: claimRequest.amountCents,
        currency: claimRequest.currency,
        createdAt: claimRequest.createdAt,
        policyId: claimRequest.policyId,
        displaySnapshotJson: claimRequest.displaySnapshotJson,
      })
      .from(claimRequest)
      .leftJoin(
        hrPerson,
        and(
          eq(hrPerson.companyId, claimRequest.companyId),
          eq(hrPerson.id, claimRequest.personId)
        )
      )
      .where(
        and(
          eq(claimRequest.companyId, a.companyId),
          inArray(claimRequest.status, ['approved', 'partially_paid', 'paid']),
          input.cursor
            ? sql`(${claimRequest.createdAt}<${input.cursor.createdAt} or (${claimRequest.createdAt}=${input.cursor.createdAt} and ${claimRequest.id}<${input.cursor.id}))`
            : undefined
        )
      )
      .orderBy(desc(claimRequest.createdAt), desc(claimRequest.id))
      .limit(21);
    const page = rows.slice(0, 20);
    const items = await Promise.all(
      page.map(async (row: any) => ({
        ...row,
        displaySnapshotJson: undefined,
        display: await this.requestDisplay(
          a,
          row,
          input.locale,
          read.viewerEpoch
        ),
      }))
    );
    await atomic(() => [...payment.guards, ...read.guards]);
    await this.authority.authorize(a, 'claim.pay');
    await this.authority.authorize(a, 'claim.read');
    const last = page.at(-1);
    return {
      companyId: a.companyId,
      items,
      nextCursor:
        rows.length > 20 && last
          ? { createdAt: last.createdAt, id: last.id }
          : null,
    };
  }
  /** Payroll drill-down is scoped to one authorized employee and whole claim months. */
  async payrollPending(a: Actor, raw: unknown) {
    identity.parse(a);
    const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
    const input = z
      .object({
        personId: id,
        startMonth: month,
        endMonth: month,
        cursor: z
          .object({ createdAt: z.number().int().nonnegative().safe(), id })
          .strict()
          .optional(),
        locale: z.string().min(1).max(64).optional(),
      })
      .strict()
      .parse(raw);
    const toMonth = (v: string) =>
      Number(v.slice(0, 4)) * 12 + Number(v.slice(5, 7));
    if (
      toMonth(input.endMonth) < toMonth(input.startMonth) ||
      toMonth(input.endMonth) - toMonth(input.startMonth) > 2
    )
      throw new ClaimError('INVALID_REQUEST', 400);
    const access = await this.authority.authorize(
      a,
      'claim.read',
      input.personId
    );
    const rows = await db()
      .select({
        id: claimRequest.id,
        personId: claimRequest.personId,
        personName: hrPerson.fullName,
        applicantUserId: claimRequest.applicantUserId,
        createdBy: claimRequest.createdBy,
        status: claimRequest.status,
        version: claimRequest.version,
        amountCents: claimRequest.amountCents,
        currency: claimRequest.currency,
        createdAt: claimRequest.createdAt,
        policyId: claimRequest.policyId,
        displaySnapshotJson: claimRequest.displaySnapshotJson,
      })
      .from(claimRequest)
      .leftJoin(
        hrPerson,
        and(
          eq(hrPerson.companyId, claimRequest.companyId),
          eq(hrPerson.id, claimRequest.personId)
        )
      )
      .where(
        and(
          eq(claimRequest.companyId, a.companyId),
          eq(claimRequest.personId, input.personId),
          eq(claimRequest.status, 'submitted'),
          sql`${claimRequest.bucketMonth} between ${input.startMonth} and ${input.endMonth}`,
          input.cursor
            ? sql`(${claimRequest.createdAt}<${input.cursor.createdAt} or (${claimRequest.createdAt}=${input.cursor.createdAt} and ${claimRequest.id}<${input.cursor.id}))`
            : undefined
        )
      )
      .orderBy(desc(claimRequest.createdAt), desc(claimRequest.id))
      .limit(21);
    const hasMore = rows.length > 20;
    const page = rows.slice(0, 20);
    const items = await Promise.all(
      page.map(async (row: any) => ({
        ...row,
        displaySnapshotJson: undefined,
        display: await this.requestDisplay(
          a,
          row,
          input.locale,
          access.viewerEpoch
        ),
      }))
    );
    await atomic(() => access.guards);
    await this.authority.authorize(a, 'claim.read', input.personId);
    const last = page.at(-1);
    return {
      personId: input.personId,
      startMonth: input.startMonth,
      endMonth: input.endMonth,
      items,
      nextCursor:
        hasMore && last ? { createdAt: last.createdAt, id: last.id } : null,
    };
  }
  async configuration(
    a: Actor,
    raw: unknown
  ): Promise<ClaimConfigurationProjection> {
    identity.parse(a);
    const input = z
      .object({ locale: z.string().min(1).max(64).optional() })
      .strict()
      .parse(raw);
    let auth;
    try {
      auth = await this.authority.authorize(a, 'claim.submit');
    } catch (e) {
      if (!(e instanceof ClaimError) || e.status !== 403) throw e;
      auth = await this.authority.authorize(a, 'claim.read');
    }
    const categories = await db()
      .select()
      .from(claimCategory)
      .where(eq(claimCategory.companyId, a.companyId));
    const items: ClaimCategoryProjection[] = [];
    for (const category of categories) {
      const { definition, snapshot } = await this.policySnapshot(
        a,
        category.policyId
      );
      items.push({
        category: category.category,
        policyId: category.policyId,
        policyRevision: category.version,
        currency: definition.currency,
        definition,
        display: projectClaimText(snapshot, input.locale, auth.viewerEpoch),
      });
    }
    return {
      personId: auth.personId,
      capabilities: {
        create:
          !!auth.personId &&
          (await this.capability(a, 'claim.submit', auth.personId)) &&
          (await this.subjectAvailable(a, auth.personId)),
        readOwn:
          !!auth.personId &&
          (await this.capability(a, 'claim.submit', auth.personId)),
        review: await this.capability(a, 'claim.review'),
        readPending: await this.capability(a, 'claim.read'),
        pendingPagination: !!this.authority.pendingScope,
        ownPagination: true,
        financePagination: true,
        managePolicies: await this.capability(a, 'claim.policy.manage'),
        pay:
          (await this.capability(a, 'claim.pay')) &&
          (await this.capability(a, 'claim.read')),
      },
      categories: items,
    };
  }
  async eligibility(a: Actor, raw: unknown) {
    identity.parse(a);
    const input = z
      .object({
        personId: id,
        category: id,
        occurredOn: z.iso.date(),
        locale: z.string().min(1).max(64).optional(),
      })
      .strict()
      .parse(raw);
    const subject = await this.authority.subject(a, input.personId);
    await this.authority.authorize(
      a,
      subject.userId === a.userId ? 'claim.submit' : 'claim.read',
      input.personId
    );
    const [category] = await db()
      .select()
      .from(claimCategory)
      .where(
        and(
          eq(claimCategory.companyId, a.companyId),
          eq(claimCategory.category, input.category)
        )
      );
    if (!category) throw new ClaimError('CATEGORY_NOT_FOUND', 404);
    const policySnapshot = await this.policySnapshot(a, category.policyId);
    const p = policySnapshot.definition;
    const buckets = [];
    for (const [bucket, limit] of [
      [input.occurredOn.slice(0, 7), p.monthly],
      [input.occurredOn.slice(0, 4), p.yearly],
    ] as const) {
      const quotaId = keyId(
        a.companyId,
        input.personId,
        input.category,
        bucket
      );
      const [quota] = await db()
        .select()
        .from(claimQuota)
        .where(where(a, claimQuota, quotaId));
      const grantedCents =
        limit.mode === 'limited'
          ? p.prorate
            ? proratedLimit(
                limit.cents,
                bucket,
                subject.eligibleFrom,
                subject.eligibleTo
              )
            : limit.cents
          : null;
      buckets.push({
        bucket,
        mode: limit.mode,
        grantedCents,
        reservedCents: quota?.reservedCents ?? 0,
        spentCents: quota?.spentCents ?? 0,
        availableCents:
          grantedCents === null
            ? null
            : Math.max(
                0,
                grantedCents -
                  (quota?.reservedCents ?? 0) -
                  (quota?.spentCents ?? 0)
              ),
      });
    }
    const currentSubject = await this.authority.subject(a, input.personId);
    if (
      currentSubject.userId !== subject.userId ||
      currentSubject.eligibleFrom !== subject.eligibleFrom ||
      currentSubject.eligibleTo !== subject.eligibleTo
    )
      throw new ClaimError('SUBJECT_CHANGED', 409);
    const finalAuth = await this.authority.authorize(
      a,
      currentSubject.userId === a.userId ? 'claim.submit' : 'claim.read',
      input.personId
    );
    // Re-read the category and both quota buckets in one statement. A policy
    // publication or reservation during this projection must not return a
    // mixture of old and new figures as a current allowance.
    const quotaChecks = buckets.map((bucket) => {
      const quotaId = keyId(
        a.companyId,
        input.personId,
        input.category,
        bucket.bucket
      );
      return sql`coalesce((select q.reserved_cents from ${claimQuota} q where q.id=${quotaId} and q.company_id=${a.companyId}),0)=${bucket.reservedCents}
        and coalesce((select q.spent_cents from ${claimQuota} q where q.id=${quotaId} and q.company_id=${a.companyId}),0)=${bucket.spentCents}`;
    });
    const [unchanged] = await db()
      .select({ id: claimCategory.id })
      .from(claimCategory)
      .where(
        and(
          eq(claimCategory.id, category.id),
          eq(claimCategory.companyId, a.companyId),
          eq(claimCategory.policyId, category.policyId),
          eq(claimCategory.version, category.version),
          ...quotaChecks
        )
      )
      .limit(1);
    if (!unchanged) throw new ClaimError('CLAIM_ELIGIBILITY_CHANGED', 409);
    return {
      personId: input.personId,
      policyId: category.policyId,
      policyRevision: category.version,
      currency: p.currency,
      perClaim: p.perClaim,
      display: projectClaimText(
        policySnapshot.snapshot,
        input.locale,
        finalAuth.viewerEpoch
      ),
      eligible:
        input.occurredOn <= claimToday() &&
        input.occurredOn >= currentSubject.eligibleFrom &&
        (!currentSubject.eligibleTo ||
          input.occurredOn <= currentSubject.eligibleTo),
      buckets,
    };
  }
  /** Minimal payroll selector projection; no receipts, evidence, or private notes. */
  async payrollCandidates(a: Actor, raw: unknown) {
    const input = z
      .object({
        personId: id,
        locale: z.string().min(1).max(64).optional(),
        page: z.coerce.number().int().min(1).max(100000).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      })
      .strict()
      .parse(raw);
    const auth = await this.authority.authorize(a, 'claim.pay', input.personId);
    const condition = and(
      eq(claimRequest.companyId, a.companyId),
      eq(claimRequest.personId, input.personId),
      eq(claimRequest.status, 'approved'),
      eq(claimRequest.currency, 'SGD'),
      eq(claimRequest.paidCents, 0),
      eq(claimRequest.allocatedCents, 0),
      sql`not exists(select 1 from ${claimPaymentAllocation} pa where pa.company_id=${a.companyId} and pa.request_id=${claimRequest.id} and pa.state in ('reserved','paid'))`
    )!;
    const rows: Array<typeof claimRequest.$inferSelect> = await db()
      .select()
      .from(claimRequest)
      .where(condition)
      .orderBy(desc(claimRequest.createdAt), claimRequest.id)
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    const [count] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(claimRequest)
      .where(condition);
    const items = [];
    for (const row of rows) {
      const display = await this.requestDisplay(
        a,
        row,
        input.locale,
        auth.viewerEpoch
      );
      items.push({
        id: row.id,
        version: row.version,
        amountCents: row.amountCents,
        currency: row.currency,
        display: { nameResolution: { text: display.nameResolution.text } },
      });
    }
    await this.authority.authorize(a, 'claim.pay', input.personId);
    return {
      items,
      page: input.page,
      pageSize: input.pageSize,
      total: Number(count.n),
    };
  }

  async expensePaymentFacts(a: Actor, requestId: string) {
    const r = await this.row(a, requestId);
    await this.authority.authorize(a, 'claim.pay', r.personId);
    return db()
      .select({
        id: claimExpensePayment.id,
        amountCents: claimExpensePayment.amountCents,
        currency: claimExpensePayment.currency,
        paidOn: claimExpensePayment.paidOn,
        method: claimExpensePayment.method,
        reference: claimExpensePayment.reference,
        evidence: claimExpensePayment.evidence,
        status: claimExpensePayment.status,
        version: claimExpensePayment.version,
        recordedBy: claimExpensePayment.recordedBy,
        voidedBy: claimExpensePayment.voidedBy,
        voidReason: claimExpensePayment.voidReason,
        createdAt: claimExpensePayment.createdAt,
      })
      .from(claimExpensePayment)
      .where(
        and(
          eq(claimExpensePayment.companyId, a.companyId),
          eq(claimExpensePayment.requestId, r.id)
        )
      )
      .orderBy(desc(claimExpensePayment.createdAt));
  }

  /** Records an operator-attested external payment; this does not initiate or verify a transfer. */
  async recordExpensePayment(a: Actor, raw: unknown) {
    const input = changed
      .extend({
        amountCents: z.number().int().positive().max(1_000_000_000),
        paidOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine((value) => {
            const date = new Date(value + 'T00:00:00Z');
            return (
              Number.isFinite(date.getTime()) &&
              date.toISOString().slice(0, 10) === value
            );
          }),
        method: z.enum(['bank_transfer', 'cash', 'other']),
        reference: z.string().trim().min(1).max(200),
        evidence: z.string().trim().min(1).max(500),
        reason,
        confirmedExternalPayment: z.literal(true),
      })
      .strict()
      .parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.authority.authorize(a, 'claim.pay', r.personId);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'payment.expense.record', input })
    );
    if (replay) return replay;
    const tenantClock = await claimTenantClock(a.companyId);
    if (input.paidOn > tenantClock.today)
      throw new ClaimError('INVALID_PAYMENT_DATE');
    if (
      r.version !== input.version ||
      !['approved', 'partially_paid'].includes(r.status)
    )
      throw new ClaimError('CLAIM_NOT_PAYABLE', 409);
    if (r.paidCents + r.allocatedCents + input.amountCents > r.amountCents)
      throw new ClaimError('CLAIM_PAYMENT_EXCEEDS_BALANCE', 409);
    const paymentId = randomUUID(),
      allocationId = randomUUID(),
      paid = r.paidCents + input.amountCents;
    const duplicateReference = async () =>
      (
        await db()
          .select({ id: claimExpensePayment.id })
          .from(claimExpensePayment)
          .where(
            and(
              eq(claimExpensePayment.companyId, a.companyId),
              eq(claimExpensePayment.method, input.method),
              eq(claimExpensePayment.reference, input.reference)
            )
          )
          .limit(1)
      ).length > 0;
    if (await duplicateReference())
      throw new ClaimError('PAYMENT_REFERENCE_USED', 409);
    try {
      return await this.commit(
        a,
        'payment.expense.record',
        input.operationKey,
        input,
        r.id,
        r.version + 1,
        [
          ...auth.guards,
          tenantClock.guard,
          this.cas(a, r),
          guard({
            table: claimRequest,
            column: 'id',
            where: where(a, claimRequest, r.id),
            require: sql`not exists (select 1 from ${claimPaymentAllocation} existing_allocation where existing_allocation.company_id=${a.companyId} and existing_allocation.request_id=${r.id} and existing_allocation.state in ('reserved','paid') and existing_allocation.source_kind<>'expense')`,
            message: 'CLAIM_PAYMENT_ROUTE_CONFLICT',
          }),
        ],
        (q) => [
          q.insert(claimExpensePayment).values({
            id: paymentId,
            companyId: a.companyId,
            requestId: r.id,
            allocationId,
            personId: r.personId,
            amountCents: input.amountCents,
            currency: r.currency,
            paidOn: input.paidOn,
            method: input.method,
            reference: input.reference,
            evidence: input.evidence,
            recordedBy: a.userId,
            status: 'recorded',
            version: 1,
            createdAt: now(),
          }),
          q.insert(claimPaymentAllocation).values({
            id: allocationId,
            companyId: a.companyId,
            requestId: r.id,
            sourceKind: 'expense',
            sourceId: paymentId,
            sourceVersion: 1,
            amountCents: input.amountCents,
            currency: r.currency,
            state: 'paid',
            evidenceId: paymentId,
            version: 1,
            createdAt: now(),
          }),
          q
            .update(claimRequest)
            .set({
              paidCents: paid,
              status: paid === r.amountCents ? 'paid' : 'partially_paid',
              version: r.version + 1,
              updatedAt: now(),
            })
            .where(where(a, claimRequest, r.id)),
        ],
        input.reason,
        { paymentId, allocationId }
      );
    } catch (error) {
      if (await duplicateReference())
        throw new ClaimError('PAYMENT_REFERENCE_USED', 409);
      throw error;
    }
  }

  /** Corrects a false entry only after the operator confirms no payment occurred. */
  async voidExpensePayment(a: Actor, raw: unknown) {
    const input = changed
      .extend({
        paymentId: id,
        paymentVersion: version,
        reason,
        confirmedNoPaymentOccurred: z.literal(true),
      })
      .strict()
      .parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.authority.authorize(a, 'claim.pay', r.personId);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'payment.expense.void', input })
    );
    if (replay) return replay;
    if (r.version !== input.version)
      throw new ClaimError('CLAIM_VERSION_CONFLICT', 409);
    const [payment] = await db()
      .select()
      .from(claimExpensePayment)
      .where(where(a, claimExpensePayment, input.paymentId));
    if (
      !payment ||
      payment.requestId !== r.id ||
      payment.version !== input.paymentVersion ||
      payment.status !== 'recorded'
    )
      throw new ClaimError('PAYMENT_NOT_VOIDABLE', 409);
    const [allocation] = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(where(a, claimPaymentAllocation, payment.allocationId));
    if (
      !allocation ||
      allocation.requestId !== r.id ||
      allocation.sourceKind !== 'expense' ||
      allocation.sourceId !== payment.id ||
      allocation.state !== 'paid' ||
      allocation.amountCents !== payment.amountCents ||
      r.paidCents < payment.amountCents
    )
      throw new ClaimError('PAYMENT_NOT_VOIDABLE', 409);
    const paid = r.paidCents - payment.amountCents;
    return this.commit(
      a,
      'payment.expense.void',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [
        ...auth.guards,
        this.cas(a, r),
        guard({
          table: claimExpensePayment,
          column: 'id',
          where: where(a, claimExpensePayment, payment.id),
          require: and(
            eq(claimExpensePayment.version, payment.version),
            eq(claimExpensePayment.status, 'recorded')
          )!,
          message: 'PAYMENT_CHANGED',
        }),
        guard({
          table: claimPaymentAllocation,
          column: 'id',
          where: where(a, claimPaymentAllocation, allocation.id),
          require: and(
            eq(claimPaymentAllocation.version, allocation.version),
            eq(claimPaymentAllocation.state, 'paid')
          )!,
          message: 'ALLOCATION_CHANGED',
        }),
      ],
      (q) => [
        q
          .update(claimExpensePayment)
          .set({
            status: 'void',
            voidedBy: a.userId,
            voidReason: input.reason,
            version: payment.version + 1,
          })
          .where(where(a, claimExpensePayment, payment.id)),
        q
          .update(claimPaymentAllocation)
          .set({ state: 'released', version: allocation.version + 1 })
          .where(where(a, claimPaymentAllocation, allocation.id)),
        q
          .update(claimRequest)
          .set({
            paidCents: paid,
            status: paid > 0 ? 'partially_paid' : 'approved',
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
      ],
      input.reason,
      { paymentId: payment.id }
    );
  }

  async reservePayment(a: Actor, raw: unknown) {
    const input = changed
      .extend({
        sourceKind: z.enum(['payroll', 'expense']),
        sourceId: id,
        sourceVersion: version,
        amountCents: z.number().int().positive().max(1_000_000_000),
      })
      .strict()
      .parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.authority.authorize(a, 'claim.pay', r.personId);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: 'payment.reserve', input })
    );
    if (replay) return replay;
    if (
      r.version !== input.version ||
      !['approved', 'partially_paid'].includes(r.status)
    )
      throw new ClaimError('CLAIM_NOT_PAYABLE', 409);
    if (r.paidCents + r.allocatedCents + input.amountCents > r.amountCents)
      throw new ClaimError('CLAIM_PAYMENT_EXCEEDS_BALANCE', 409);
    const allocationId = keyId(
      a.companyId,
      r.id,
      input.sourceKind,
      input.sourceId
    );
    const paymentPlan = await this.authority.payment(a, {
      ...input,
      claimRequestId: r.id,
      allocationId,
      personId: r.personId,
      currency: r.currency,
      phase: 'reserve',
    });
    return this.commit(
      a,
      'payment.reserve',
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [
        ...auth.guards,
        ...paymentPlan.guards,
        this.cas(a, r),
        guard({
          table: claimRequest,
          column: 'id',
          where: where(a, claimRequest, r.id),
          require: sql`not exists (select 1 from ${claimPaymentAllocation} existing_allocation where existing_allocation.company_id=${a.companyId} and existing_allocation.request_id=${r.id} and existing_allocation.state in ('reserved','paid') and existing_allocation.source_kind<>${input.sourceKind})`,
          message: 'CLAIM_PAYMENT_ROUTE_CONFLICT',
        }),
      ],
      (q) => [
        ...paymentPlan.steps(q),
        q
          .update(claimRequest)
          .set({
            allocatedCents: sql`${claimRequest.allocatedCents}+${input.amountCents}`,
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
        q.insert(claimPaymentAllocation).values({
          id: allocationId,
          companyId: a.companyId,
          requestId: r.id,
          sourceKind: input.sourceKind,
          sourceId: input.sourceId,
          sourceVersion: input.sourceVersion,
          amountCents: input.amountCents,
          currency: r.currency,
          state: 'reserved',
          createdAt: now(),
        }),
      ],
      '',
      { allocationId }
    );
  }
  async settlePayment(a: Actor, raw: unknown) {
    const input = changed
      .extend({
        allocationId: id,
        allocationVersion: version,
        decision: z.enum(['confirm', 'release']),
        evidenceId: id.optional(),
        reason,
      })
      .strict()
      .parse(raw);
    const r = await this.row(a, input.id);
    const auth = await this.authority.authorize(a, 'claim.pay', r.personId);
    const replay = await this.replay(
      a,
      input.operationKey,
      digest({ action: `payment.${input.decision}`, input })
    );
    if (replay) return replay;
    if (r.version !== input.version)
      throw new ClaimError('CLAIM_VERSION_CONFLICT', 409);
    const [allocation] = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(where(a, claimPaymentAllocation, input.allocationId));
    if (
      !allocation ||
      allocation.requestId !== r.id ||
      allocation.version !== input.allocationVersion ||
      allocation.state !== 'reserved'
    )
      throw new ClaimError('ALLOCATION_NOT_SETTLEABLE', 409);
    if (input.decision === 'confirm' && !input.evidenceId)
      throw new ClaimError('PAYMENT_EVIDENCE_REQUIRED');
    const paymentPlan = await this.authority.payment(a, {
      sourceKind: allocation.sourceKind as 'payroll' | 'expense',
      claimRequestId: r.id,
      allocationId: allocation.id,
      sourceId: allocation.sourceId,
      sourceVersion: allocation.sourceVersion,
      personId: r.personId,
      currency: r.currency,
      amountCents: allocation.amountCents,
      phase: input.decision,
      evidenceId: input.evidenceId,
    });
    const paid =
      r.paidCents + (input.decision === 'confirm' ? allocation.amountCents : 0);
    return this.commit(
      a,
      `payment.${input.decision}`,
      input.operationKey,
      input,
      r.id,
      r.version + 1,
      [
        ...auth.guards,
        ...paymentPlan.guards,
        this.cas(a, r),
        guard({
          table: claimPaymentAllocation,
          column: 'id',
          where: where(a, claimPaymentAllocation, allocation.id),
          require: and(
            eq(claimPaymentAllocation.version, allocation.version),
            eq(claimPaymentAllocation.state, 'reserved')
          )!,
          message: 'ALLOCATION_CHANGED',
        }),
      ],
      (q) => [
        ...paymentPlan.steps(q),
        q
          .update(claimRequest)
          .set({
            allocatedCents: sql`${claimRequest.allocatedCents}-${allocation.amountCents}`,
            paidCents: paid,
            status:
              paid === r.amountCents
                ? 'paid'
                : paid > 0
                  ? 'partially_paid'
                  : 'approved',
            version: r.version + 1,
            updatedAt: now(),
          })
          .where(where(a, claimRequest, r.id)),
        q
          .update(claimPaymentAllocation)
          .set({
            state: input.decision === 'confirm' ? 'paid' : 'released',
            evidenceId: input.evidenceId ?? null,
            version: allocation.version + 1,
          })
          .where(where(a, claimPaymentAllocation, allocation.id)),
      ],
      input.reason
    );
  }
}
