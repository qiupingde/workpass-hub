/**
 * Reviewed IPA import onto an existing person, as ONE atomic write: profile
 * changes, the application (created, moved to ipa_approved, or the second
 * copy attached), the single declared salary_terms record and the archived
 * PDF either all land or none do.
 *
 * The PDF is re-read here, so the identity comparison and the per-field
 * "extracted vs typed" provenance never depend on what the browser claims.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAuditLog,
  hrDocument,
  hrPerson,
  hrRecord,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';
import {
  applicationSchema,
  assertPermission,
  auditEvent,
  auditLogValues,
  day,
  HrError,
  permissionGuard,
  personSchema,
  requireApplication,
  requirePerson,
  singaporeToday,
  text,
  versionGuard,
} from '@/modules/hr/core';
import { assessIdentity, sameValue } from '@/modules/hr/ipa-identity';
import { parseIpaText, type IpaFields } from '@/modules/hr/ipa-parser';
import {
  parseSalaryTermsDetails,
  SALARY_TERM_KEYS,
  salaryTermsDetailsSchema,
} from '@/modules/hr/salary-terms';
import { getUuid } from '@/lib/hash';

import { extractPdfText, validateFile, validateFileSignature } from './pdf';
import { deletePrivateFile, writePrivateFile } from './private-files';

export const IPA_PERSON_FIELDS = [
  'fullName',
  'passportNumber',
  'nationality',
  'dob',
  'gender',
  'fin',
  'wpNumber',
  'occupation',
] as const;
export const IPA_APPLICATION_FIELDS = [
  'employerName',
  'reference',
  'submittedOn',
  'ipaExpiry',
] as const;
/** Parser key → reviewed field key. */
const EXTRACTED: Record<string, keyof IpaFields> = {
  'person.fullName': 'fullName',
  'person.passportNumber': 'passportNumber',
  'person.nationality': 'nationality',
  'person.dob': 'dob',
  'person.gender': 'gender',
  'person.fin': 'fin',
  'person.wpNumber': 'wpNumber',
  'person.occupation': 'occupation',
  'application.employerName': 'employer',
  'application.submittedOn': 'appliedOn',
  'application.ipaExpiry': 'ipaExpiry',
  'salary.basicSalaryCents': 'salaryCents',
  'salary.fixedAllowanceCents': 'fixedAllowanceCents',
  'salary.monthlySalaryCents': 'monthlySalaryCents',
  'salary.housingDeductionCents': 'housingDeductionCents',
  'salary.otherDeductionCents': 'deductionsCents',
  'salary.otRateCents': 'otRateCents',
  'salary.dailyRateCents': 'dailyRateCents',
  'salary.levyCents': 'levyCents',
  'salary.weeklyHours': 'weeklyHours',
  'salary.workingDays': 'workingDays',
  'salary.industry': 'industry',
  'salary.sbReference': 'sbReference',
  'salary.housingProvided': 'housingProvided',
};

const field = text(300).default('');
const payloadSchema = z.object({
  personId: z.string().min(1),
  personVersion: z.number().int().positive(),
  applicationId: z.string().min(1).nullable().default(null),
  applicationVersion: z.number().int().positive().optional(),
  person: z.object(
    Object.fromEntries(IPA_PERSON_FIELDS.map((k) => [k, field])) as Record<
      (typeof IPA_PERSON_FIELDS)[number],
      typeof field
    >
  ),
  application: z.object({
    ...(Object.fromEntries(
      IPA_APPLICATION_FIELDS.map((k) => [k, field])
    ) as Record<(typeof IPA_APPLICATION_FIELDS)[number], typeof field>),
    officialStatus: text(200).default(''),
  }),
  salary: salaryTermsDetailsSchema
    .pick(
      Object.fromEntries(SALARY_TERM_KEYS.map((k) => [k, true])) as Record<
        (typeof SALARY_TERM_KEYS)[number],
        true
      >
    )
    .strict()
    .default({}),
  /** Keys ("person.fullName", "salary.levyCents") the reviewer chose to overwrite. */
  acceptChanges: z.array(z.string().max(80)).max(60).default([]),
  /** Required when the IPA looks like a different person from the profile. */
  confirmIdentity: z.boolean().default(false),
  changeReason: text(2000).default(''),
  /** Localised record title and note shown to HR; never a legal statement. */
  salaryTitle: text(200).default(''),
  salaryNotes: text(2000).default(''),
});
export type IpaImportPayload = z.input<typeof payloadSchema>;
type Provenance = Record<string, 'extracted' | 'typed' | 'kept'>;

const present = (v: unknown) => v !== undefined && v !== null && v !== '';
const describe = (key: string, stored: unknown, incoming: unknown) =>
  `${key}: ${String(stored)} → ${String(incoming)}`;

/**
 * Keep reviewed values unless the reviewer explicitly accepted the change.
 * Blank incoming values never clear stored ones.
 */
function merge(
  prefix: string,
  keys: readonly string[],
  stored: Record<string, unknown>,
  incoming: Record<string, unknown>,
  accepted: Set<string>,
  extracted: IpaFields,
  provenance: Provenance,
  conflicts: string[]
) {
  const changes: Record<string, unknown> = {};
  for (const key of keys) {
    const name = `${prefix}.${key}`;
    const next = incoming[key];
    const before = stored[key];
    if (!present(next)) {
      if (present(before)) provenance[name] = 'kept';
      continue;
    }
    const equal =
      typeof next === 'number' || typeof before === 'number'
        ? Number(before) === Number(next) && present(before)
        : present(before) && sameValue(key, before, next);
    const source = extracted[EXTRACTED[name]];
    const fromSource =
      present(source) &&
      (typeof next === 'number'
        ? Number(source) === next
        : sameValue(key, source, next));
    provenance[name] = fromSource ? 'extracted' : equal ? 'kept' : 'typed';
    if (equal) continue;
    if (present(before) && !accepted.has(name)) {
      conflicts.push(describe(name, before, next));
      continue;
    }
    changes[key] = next;
  }
  return changes;
}

export async function importIpa(ctx: HrContext, form: FormData) {
  for (const permission of [
    'person.write',
    'application.write',
    'record.write',
    'documents.write',
  ])
    assertPermission(ctx, permission);
  if (form.getAll('file').length !== 1)
    throw new HrError('Upload exactly one PDF.');
  const file = form.get('file');
  if (!validateFile(file, true)) throw new HrError('Invalid file.');
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get('payload') ?? ''));
  } catch {
    throw new HrError('Invalid import payload.');
  }
  const input = payloadSchema.parse(raw);
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, 'application/pdf');
  // pdf.js detaches the buffer it reads; keep the original for archiving.
  const parsed = parseIpaText(await extractPdfText(bytes.slice()));
  const extracted = parsed.fields;
  const accepted = new Set(input.acceptChanges);

  const person = await requirePerson(ctx, input.personId);
  if (person.version !== input.personVersion)
    throw new HrError('Person changed. Reload before importing.', 409);

  // Whose IPA is this? Compare the document itself with the stored identity.
  const evidence = Object.fromEntries(
    ['fullName', 'passportNumber', 'fin', 'dob'].map((k) => [
      k,
      (extracted as Record<string, unknown>)[k] ??
        (input.person as Record<string, string>)[k],
    ])
  ) as Record<string, string>;
  const identity = assessIdentity(person, evidence);
  if (identity.status === 'mismatch' && !input.confirmIdentity)
    throw new HrError(
      `This IPA does not match the selected person (${identity.conflicts
        .map((c) => describe(c.field, c.stored, c.incoming))
        .join(
          '; '
        )}). Choose the correct person or confirm the identity change.`,
      409
    );
  if (identity.status === 'mismatch' && !input.changeReason)
    throw new HrError(
      'Give a reason for attaching an IPA that does not match the profile.'
    );

  const provenance: Provenance = {};
  const conflicts: string[] = [];
  const personChanges = merge(
    'person',
    IPA_PERSON_FIELDS,
    person,
    input.person,
    accepted,
    extracted,
    provenance,
    conflicts
  );

  const old = input.applicationId
    ? await requireApplication(ctx, input.applicationId, person.id)
    : null;
  if (old && old.version !== input.applicationVersion)
    throw new HrError('Application changed. Reload before importing.', 409);
  if (
    old &&
    !['draft', 'submitted', 'ipa_approved', 'preparing'].includes(old.status)
  )
    throw new HrError(
      'This application is past the IPA stage. Upload the IPA as a document instead.'
    );
  const toApproved = !old || ['draft', 'submitted'].includes(old.status);
  if (
    old?.ipaExpiry &&
    input.application.ipaExpiry &&
    input.application.ipaExpiry !== old.ipaExpiry &&
    !toApproved
  )
    throw new HrError(
      `This IPA's expiry (${input.application.ipaExpiry}) differs from the application (${old.ipaExpiry}). Use IPA extension to preserve its history; nothing was saved.`
    );
  const appChanges = merge(
    'application',
    IPA_APPLICATION_FIELDS,
    old ?? {},
    input.application,
    accepted,
    extracted,
    provenance,
    conflicts
  );

  // One declared salary_terms record per application; a later copy updates it.
  const [oldTerms] = old
    ? await db()
        .select()
        .from(hrRecord)
        .where(
          and(
            eq(hrRecord.companyId, ctx.companyId),
            eq(hrRecord.applicationId, old.id),
            eq(hrRecord.kind, 'salary_terms')
          )
        )
        .orderBy(desc(hrRecord.createdAt))
        .limit(1)
    : [];
  const oldDetails: Record<string, unknown> = oldTerms
    ? JSON.parse(oldTerms.detailsJson || '{}')
    : {};
  // Records from the earlier dialog used salaryCents / deductionsCents.
  const storedTerms = {
    ...oldDetails,
    basicSalaryCents: oldDetails.basicSalaryCents ?? oldDetails.salaryCents,
    otherDeductionCents:
      oldDetails.otherDeductionCents ?? oldDetails.deductionsCents,
  };
  const termChanges = merge(
    'salary',
    SALARY_TERM_KEYS,
    storedTerms,
    input.salary,
    accepted,
    extracted,
    provenance,
    conflicts
  );
  if (conflicts.length)
    throw new HrError(
      `The IPA differs from reviewed data. Keep the stored values or explicitly accept each change: ${conflicts.join('; ')}`,
      409
    );

  const time = Date.now();
  const today = singaporeToday();
  const reason = input.changeReason || 'Reviewed IPA import';
  const nextPerson = Object.keys(personChanges).length
    ? personSchema.parse({ ...person, ...personChanges })
    : null;
  const documentId = randomUUID();
  const appId = old?.id ?? getUuid();
  const appInput = applicationSchema.parse({
    ...(old ?? { type: 'new', origin: 'ipa' }),
    ...appChanges,
    personId: person.id,
    officialStatus:
      input.application.officialStatus || old?.officialStatus || '',
    officialCheckedAt: today,
  });
  if (!old && !appInput.ipaExpiry)
    throw new HrError('Reviewed IPA expiry is required.');
  const status = toApproved ? 'ipa_approved' : old!.status;
  const personAfter = { ...person, ...(nextPerson ?? {}) };
  const hasTerms =
    Object.keys(termChanges).length > 0 ||
    (!!oldTerms && Object.values(input.salary).some(present));
  const source = {
    documentId,
    kind: parsed.kind,
    importedAt: time,
    importedBy: ctx.userId,
    extracted: Object.entries(provenance)
      .filter(([k, v]) => k.startsWith('salary.') && v === 'extracted')
      .map(([k]) => k.slice(7)),
    typed: Object.entries(provenance)
      .filter(([k, v]) => k.startsWith('salary.') && v === 'typed')
      .map(([k]) => k.slice(7)),
  };
  const termsDetails = hasTerms
    ? parseSalaryTermsDetails({
        ...oldDetails,
        salaryCents: undefined,
        deductionsCents: undefined,
        ...(oldTerms
          ? {
              basicSalaryCents: storedTerms.basicSalaryCents,
              otherDeductionCents: storedTerms.otherDeductionCents,
            }
          : {}),
        ...termChanges,
        notes: oldDetails.notes ?? (input.salaryNotes || undefined),
        sources: [
          ...(Array.isArray(oldDetails.sources) ? oldDetails.sources : []),
          source,
        ],
      })
    : null;
  const termsId = oldTerms?.id ?? getUuid();
  const terms = termsDetails
    ? {
        personId: person.id,
        applicationId: appId,
        kind: 'salary_terms',
        title:
          oldTerms?.title ?? (input.salaryTitle || 'Declared IPA salary terms'),
        reference: appInput.reference,
        startOn: oldTerms?.startOn ?? appInput.submittedOn,
        amountCents:
          typeof termsDetails.basicSalaryCents === 'number'
            ? termsDetails.basicSalaryCents
            : null,
        detailsJson: JSON.stringify(termsDetails),
      }
    : null;
  // Capture the terms reviewed in this import only when creating the first
  // snapshot; an earlier submission snapshot must remain byte-for-byte intact.
  const snapshotJson =
    toApproved && !old?.snapshotJson && (!old || old.status === 'draft')
      ? JSON.stringify({
          person: personAfter,
          application: { ...appInput, id: appId, status },
          records: terms
            ? [{ ...terms, id: termsId }]
            : oldTerms
              ? [oldTerms]
              : [],
          source: 'ipa_import_review',
          documentId,
          documentKind: parsed.kind,
          provenance,
          capturedAt: time,
          capturedBy: ctx.userId,
        })
      : null;
  const application = {
    ...appInput,
    status,
    snapshotJson: old?.snapshotJson ?? snapshotJson,
  };
  const document = {
    id: documentId,
    companyId: ctx.companyId,
    personId: person.id,
    applicationId: appId,
    kind: ['ipa_employer', 'ipa_worker'].includes(parsed.kind)
      ? parsed.kind
      : 'ipa_unknown',
    supersedesId: null,
    sourceType: null,
    sourceId: null,
    filename: file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180),
    mime: 'application/pdf',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    storageKey: randomUUID(),
    expiresOn: application.ipaExpiry ? day.parse(application.ipaExpiry) : null,
    version: 1,
    createdBy: ctx.userId,
    createdAt: time,
    updatedAt: time,
  };
  const ipaAudit = {
    documentKind: parsed.kind,
    warnings: parsed.warnings,
    identity: identity.status,
    identityConflicts: identity.conflicts,
    provenance,
  };
  await writePrivateFile(document.storageKey, bytes);
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      versionGuard(ctx, hrPerson, person),
      old && versionGuard(ctx, hrApplication, old),
      oldTerms && versionGuard(ctx, hrRecord, oldTerms),
      !oldTerms &&
        old &&
        guard({
          table: hrApplication,
          column: 'id',
          where: and(
            eq(hrApplication.id, old.id),
            eq(hrApplication.companyId, ctx.companyId)
          ),
          require: sql`not exists (select 1 from ${hrRecord} where ${hrRecord.companyId} = ${ctx.companyId} and ${hrRecord.applicationId} = ${old.id} and ${hrRecord.kind} = 'salary_terms')`,
          message:
            'Salary terms were added meanwhile. Reload before importing.',
        }),
      guard({
        table: hrPerson,
        column: 'id',
        where: and(
          eq(hrPerson.id, person.id),
          eq(hrPerson.companyId, ctx.companyId)
        ),
        require: sql`not exists (select 1 from ${hrDocument} where ${hrDocument.companyId} = ${ctx.companyId} and ${hrDocument.personId} = ${person.id} and ${hrDocument.sha256} = ${document.sha256} and ${hrDocument.kind} like 'ipa%')`,
        message: 'This IPA file is already archived for this person.',
      }),
      nextPerson &&
        guard({
          table: hrPerson,
          column: 'id',
          where: and(
            eq(hrPerson.id, person.id),
            eq(hrPerson.companyId, ctx.companyId)
          ),
          require: sql`not exists (select 1 from ${hrPerson} as other where other.company_id = ${ctx.companyId} and other.id <> ${person.id} and ((${nextPerson.passportNumber} is not null and other.passport_number = ${nextPerson.passportNumber}) or (${nextPerson.fin} is not null and other.fin = ${nextPerson.fin})))`,
          message:
            'Another person already has this passport or FIN. Open that profile instead.',
        }),
      nextPerson &&
        q
          .update(hrPerson)
          .set({ ...nextPerson, version: person.version + 1, updatedAt: time })
          .where(
            and(
              eq(hrPerson.id, person.id),
              eq(hrPerson.companyId, ctx.companyId)
            )
          ),
      nextPerson &&
        q.insert(hrAuditLog).values(
          auditLogValues(ctx, {
            personId: person.id,
            entityType: 'person',
            entityId: person.id,
            action: 'ipa.import',
            before: person,
            after: {
              ...personAfter,
              version: person.version + 1,
              updatedAt: time,
            },
            reason,
            sensitivity: 'person',
          })
        ),
      nextPerson &&
        q.insert(hrTimeline).values(
          auditEvent(ctx, {
            personId: person.id,
            category: 'profile',
            eventType: 'person_updated',
            title: 'Person profile updated from reviewed IPA',
            occurredOn: today,
            sourceType: 'person',
            sourceId: person.id,
            details: {
              changes: personChanges,
              identity: identity.status,
              reason,
            },
            sensitivity: 'person',
          })
        ),
      old
        ? q
            .update(hrApplication)
            .set({ ...application, version: old.version + 1, updatedAt: time })
            .where(
              and(
                eq(hrApplication.id, old.id),
                eq(hrApplication.companyId, ctx.companyId)
              )
            )
        : q.insert(hrApplication).values({
            ...application,
            id: appId,
            companyId: ctx.companyId,
            version: 1,
            createdBy: ctx.userId,
            createdAt: time,
            updatedAt: time,
          }),
      snapshotJson &&
        q
          .insert(hrApplicationSnapshot)
          .values({
            id: getUuid(),
            companyId: ctx.companyId,
            applicationId: appId,
            personId: person.id,
            snapshotJson,
            createdBy: ctx.userId,
            createdAt: time,
          })
          // A submission snapshot, once taken, stays the frozen record.
          .onConflictDoNothing(),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: person.id,
          entityType: 'application',
          entityId: appId,
          action: 'ipa.import',
          before: old,
          after: {
            ...old,
            ...application,
            id: appId,
            version: (old?.version ?? 0) + 1,
            updatedAt: time,
            ipa: ipaAudit,
          },
          reason,
          sensitivity: 'application',
        })
      ),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId: person.id,
          category: 'application',
          eventType: !old
            ? 'ipa_imported'
            : toApproved
              ? 'application_ipa_approved'
              : 'ipa_copy_attached',
          title: !old
            ? 'IPA-first application created'
            : toApproved
              ? `Application: ${old.status} → ipa_approved`
              : 'Additional IPA copy attached',
          occurredOn: today,
          sourceType: 'application',
          sourceId: appId,
          details: {
            from: old?.status ?? null,
            to: status,
            documentKind: parsed.kind,
          },
          sensitivity: 'application',
        })
      ),
      terms &&
        (oldTerms
          ? q
              .update(hrRecord)
              .set({ ...terms, version: oldTerms.version + 1, updatedAt: time })
              .where(
                and(
                  eq(hrRecord.id, oldTerms.id),
                  eq(hrRecord.companyId, ctx.companyId)
                )
              )
          : q.insert(hrRecord).values({
              ...terms,
              id: termsId,
              companyId: ctx.companyId,
              version: 1,
              createdAt: time,
              updatedAt: time,
            })),
      terms &&
        q.insert(hrAuditLog).values(
          auditLogValues(ctx, {
            personId: person.id,
            entityType: 'record',
            entityId: termsId,
            action: 'ipa.import',
            before: oldTerms ?? null,
            after: {
              ...oldTerms,
              ...terms,
              id: termsId,
              version: (oldTerms?.version ?? 0) + 1,
            },
            reason,
            sensitivity: 'application',
          })
        ),
      terms &&
        q.insert(hrTimeline).values(
          auditEvent(ctx, {
            personId: person.id,
            category: 'application',
            eventType: oldTerms
              ? 'salary_terms_updated'
              : 'salary_terms_recorded',
            title: terms.title,
            occurredOn: today,
            sourceType: 'record',
            sourceId: termsId,
            details: { changes: termChanges, documentId },
            sensitivity: 'application',
          })
        ),
      q.insert(hrDocument).values(document),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: person.id,
          entityType: 'document',
          entityId: documentId,
          action: 'document.upload',
          after: (({ storageKey, ...metadata }) => metadata)(document),
          reason,
          sensitivity: 'document',
        })
      ),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId: person.id,
          category: 'documents',
          eventType: 'document_uploaded',
          title: 'Document uploaded',
          occurredOn: today,
          sourceType: 'document',
          sourceId: documentId,
          details: { kind: document.kind, filename: document.filename },
          sensitivity: 'documents',
        })
      ),
    ]);
  } catch (e) {
    await deletePrivateFile(document.storageKey).catch(() => {});
    throw e;
  }
  return {
    personId: person.id,
    applicationId: appId,
    recordId: terms ? termsId : null,
    documentId,
    identity: identity.status,
    provenance,
  };
}
