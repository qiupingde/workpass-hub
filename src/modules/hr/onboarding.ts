/** Resumable, company-scoped onboarding. No domain records exist before commit. */
import { verifyRetainedDualIpa } from '@/server/hr/ipa-dual-proposals';
import { readVerifiedOnboardingSource } from '@/server/hr/onboarding-source-integrity';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployeeLogin,
  hrMembership,
  hrPerson,
  hrRecord,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrOnboardingFile } from '@/config/db/hr-onboarding-file-schema';
import {
  hrOnboardingDraft,
  hrOnboardingPolicy,
  type HrOnboardingDraft,
} from '@/config/db/hr-onboarding-schema';
import type { HrContext } from '@/config/hr/types';
import { supportedLocales } from '@/config/locale';
import { getUuid } from '@/lib/hash';

import {
  applicationSchema,
  assertCurrentContext,
  assertPermission,
  auditEvent,
  auditLogValues,
  getContext,
  HrError,
  permissionGuard,
  personSchema,
  requireMember,
  singaporeToday,
} from './core';
import { identityTrimCharacters } from './core/identity-normalization';
import {
  personnelCodeSnapshot,
  readPersonnelCodeSnapshot,
} from './core/personnel-code-snapshot';
import {
  salaryTermFields,
  salaryTermsInconsistency,
  salaryTermsMessage,
} from './salary-terms';

const steps = ['source', 'identity', 'application', 'checklist'] as const;
const short = z.string().trim().max(4000);
const identifier = z.string().trim().min(1).max(100);
export const configurableOnboardingFields = [
  'chineseName',
  'profileEmail',
  'homeCountryAddress',
  'singaporeAddress',
  'emergencyContactName',
  'emergencyContactRelationship',
  'emergencyContactPhone',
  'fatherName',
  'motherName',
  'previousEmployer',
] as const;
const profileFollowUpLabels: Record<
  (typeof configurableOnboardingFields)[number],
  string
> = {
  chineseName: 'Chinese name',
  profileEmail: 'Profile email',
  homeCountryAddress: 'Home country address',
  singaporeAddress: 'Singapore address',
  emergencyContactName: 'Emergency contact name',
  emergencyContactRelationship: 'Emergency contact relationship',
  emergencyContactPhone: 'Emergency contact phone',
  fatherName: 'Father name',
  motherName: 'Mother name',
  previousEmployer: 'Previous employer',
};
const policyModeSchema = z
  .enum(['optional', 'required', 'deferrable'])
  .optional();
const policyRulesSchema = z
  .object(
    Object.fromEntries(
      configurableOnboardingFields.map((key) => [key, policyModeSchema])
    ) as Record<
      (typeof configurableOnboardingFields)[number],
      typeof policyModeSchema
    >
  )
  .strict();
const policySnapshotSchema = z.object({
  version: z.number().int().nonnegative(),
  rules: policyRulesSchema,
});
const parsePolicy = (value: string) =>
  value === '{}'
    ? { version: 0, rules: {} }
    : policySnapshotSchema.parse(JSON.parse(value));
const fieldMap = <T extends readonly string[]>(names: T) =>
  Object.fromEntries(names.map((name) => [name, short.optional()])) as Record<
    T[number],
    z.ZodOptional<z.ZodString>
  >;
const details = z.preprocess(
  (value) => {
    if (typeof value === 'string') {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
    return value;
  },
  z
    .record(z.string().max(100), z.unknown())
    .refine(
      (value) => JSON.stringify(value).length <= 24000,
      'Details are too large'
    )
);
const draftDataSchema = z
  .object({
    person: z
      .object({
        ...fieldMap([
          'personnelCode',
          'fullName',
          'nationality',
          'homeRegion',
          'gender',
          'dob',
          'passportNumber',
          'passportExpiry',
          'fin',
          'wpNumber',
          'phone',
          'occupation',
          'chineseName',
          'profileEmail',
          'homeCountryAddress',
          'singaporeAddress',
          'emergencyContactName',
          'emergencyContactRelationship',
          'emergencyContactPhone',
          'fatherName',
          'motherName',
          'previousEmployer',
          'shoeSize',
        ] as const),
        payslipLocale: z.enum(['auto', ...supportedLocales]).optional(),
        detailsJson: details.optional(),
      })
      .default({}),
    application: z
      .object({
        ...fieldMap([
          'employerName',
          'employerUen',
          'mainContractor',
          'arrivalOn',
          'reference',
          'assigneeUserId',
          'submittedOn',
          'ipaExpiry',
          'officialStatus',
          'officialCheckedAt',
          'notes',
        ] as const),
        cpfNumber: z.string().trim().max(80).optional(),
      })
      .default({}),
    source: z
      .object({
        kind: z.enum(['ipa', 'passport', 'manual']),
        filename: z.string().trim().max(255).optional(),
        mime: z.enum(['application/pdf', 'image/jpeg', 'image/png']).optional(),
      })
      .default({ kind: 'manual' }),
    ipaReview: z
      .object({
        primaryId: identifier,
        secondaryId: identifier,
        samePerson: z.boolean(),
        finalized: z.boolean().optional(),
        identityConflictConfirmed: z.boolean().optional(),
        identityConflictReason: z.string().trim().max(4000).optional(),
        confirmed: z
          .object({
            fullName: z.string().max(4000).nullable(),
            passportNumber: z.string().max(4000).nullable(),
            fin: z.string().max(4000).nullable(),
            basicSalaryCents: z.number().int().nonnegative().nullable(),
            fixedAllowanceCents: z.number().int().nonnegative().nullable(),
            monthlySalaryCents: z.number().int().nonnegative().nullable(),
            housingDeductionCents: z.number().int().nonnegative().nullable(),
            otherDeductionCents: z.number().int().nonnegative().nullable(),
            otRateCents: z.number().int().nonnegative().nullable(),
            dailyRateCents: z.number().int().nonnegative().nullable(),
            levyCents: z.number().int().nonnegative().nullable(),
            weeklyHours: salaryTermFields.weeklyHours.nullable().optional(),
            workingDays: salaryTermFields.workingDays.nullable().optional(),
            industry: salaryTermFields.industry.nullable().optional(),
            sbReference: salaryTermFields.sbReference.nullable().optional(),
            housingProvided: salaryTermFields.housingProvided
              .nullable()
              .optional(),
            cpfNumber: z.string().trim().max(80).nullable().optional(),
          })
          .partial()
          .strict(),
        choices: z
          .object({
            fullName: z.enum(['primary', 'secondary', 'manual']),
            passportNumber: z.enum(['primary', 'secondary', 'manual']),
            fin: z.enum(['primary', 'secondary', 'manual']),
            basicSalaryCents: z.enum(['primary', 'secondary', 'manual']),
            fixedAllowanceCents: z.enum(['primary', 'secondary', 'manual']),
            monthlySalaryCents: z.enum(['primary', 'secondary', 'manual']),
            housingDeductionCents: z.enum(['primary', 'secondary', 'manual']),
            otherDeductionCents: z.enum(['primary', 'secondary', 'manual']),
            otRateCents: z.enum(['primary', 'secondary', 'manual']),
            dailyRateCents: z.enum(['primary', 'secondary', 'manual']),
            levyCents: z.enum(['primary', 'secondary', 'manual']),
            weeklyHours: z.enum(['primary', 'secondary', 'manual']).optional(),
            workingDays: z.enum(['primary', 'secondary', 'manual']).optional(),
            industry: z.enum(['primary', 'secondary', 'manual']).optional(),
            sbReference: z.enum(['primary', 'secondary', 'manual']).optional(),
            housingProvided: z
              .enum(['primary', 'secondary', 'manual'])
              .optional(),
            cpfNumber: z.enum(['primary', 'secondary', 'manual']).optional(),
          })
          .partial()
          .strict(),
      })
      .strict()
      .optional(),
    salaryTerms: z
      .object({
        ...Object.fromEntries(
          Object.entries(salaryTermFields).map(([key, schema]) => [
            key,
            schema.optional(),
          ])
        ),
        notes: short.optional(),
      } as unknown as {
        [K in keyof typeof salaryTermFields]: z.ZodOptional<
          (typeof salaryTermFields)[K]
        >;
      } & { notes: z.ZodOptional<typeof short> })
      .optional(),
    checklist: z
      .array(
        z.object({
          key: z.string().trim().min(1).max(80),
          title: z.string().trim().min(1).max(300),
          status: z.enum(['pending', 'done', 'deferred', 'not_applicable']),
          notes: short.optional(),
        })
      )
      .max(60)
      .refine(
        (items) => new Set(items.map((item) => item.key)).size === items.length,
        'Checklist keys must be unique'
      )
      .default([]),
    review: z
      .object({
        identityConfirmed: z.boolean().default(false),
        applicationConfirmed: z.boolean().default(false),
        checklistConfirmed: z.boolean().default(false),
      })
      .default({
        identityConfirmed: false,
        applicationConfirmed: false,
        checklistConfirmed: false,
      }),
  })
  .refine(
    (value) => JSON.stringify(value).length <= 60000,
    'Draft is too large'
  );

/** Model-visible inputs must match the fields the draft service actually retains. */
export const agentOnboardingDataSchema = z
  .object({
    person: draftDataSchema.shape.person.unwrap().strict().default({}),
    application: draftDataSchema.shape.application
      .unwrap()
      .strict()
      .default({}),
    source: z
      .object({ kind: z.enum(['ipa', 'passport', 'manual']) })
      .strict()
      .optional(),
  })
  .strict();

export type OnboardingData = z.infer<typeof draftDataSchema>;
export interface OnboardingIssue {
  step: (typeof steps)[number];
  field: string;
  message: string;
}
export interface OnboardingView extends Omit<HrOnboardingDraft, 'dataJson'> {
  data: OnboardingData;
  readiness: { ready: boolean; issues: OnboardingIssue[] };
  draftId: string;
  sourceFileRetained: boolean;
  policy: z.infer<typeof policySnapshotSchema>;
}

function allowed(ctx: HrContext) {
  assertPermission(ctx, 'person.write');
  assertPermission(ctx, 'application.write');
}
async function freshContext(ctx: HrContext) {
  const current = await getContext(ctx.userId, ctx.companyId);
  allowed(current);
  return current;
}
async function scoped(ctx: HrContext, id: string): Promise<HrOnboardingDraft> {
  const [row] = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(
      and(
        eq(hrOnboardingDraft.id, id),
        eq(hrOnboardingDraft.companyId, ctx.companyId)
      )
    );
  if (!row) throw new HrError('Onboarding draft not found', 404);
  return row;
}

/** The same readiness result drives the wizard and the authoritative commit gate. */
export function onboardingReadiness(
  origin: string,
  data: OnboardingData,
  sourceFileRetained = false,
  policy: z.infer<typeof policySnapshotSchema> = { version: 0, rules: {} },
  legacyPolicy = false
) {
  const issues: OnboardingIssue[] = [];
  const add = (step: OnboardingIssue['step'], field: string, message: string) =>
    issues.push({ step, field, message });
  for (const field of ['fullName', 'passportNumber', 'nationality'] as const)
    if (!data.person[field]?.trim())
      add(
        'identity',
        field,
        `${field} is required before creating the person.`
      );
  const person = personSchema.safeParse({ ...data.person, origin });
  for (const field of configurableOnboardingFields) {
    const mode = policy.rules[field] ?? 'optional';
    if (mode === 'optional' || data.person[field]?.trim()) continue;
    const deferred = data.checklist.find(
      (item) => item.key === 'profile_' + field
    );
    if (
      mode === 'deferrable' &&
      deferred?.status === 'deferred' &&
      deferred.notes?.trim()
    )
      continue;
    add(
      'checklist',
      field,
      `${field} is required or must be deferred under the draft policy.`
    );
  }
  if (!person.success)
    for (const issue of person.error.issues)
      if (!issues.some((i) => i.field === issue.path.join('.')))
        add('identity', issue.path.join('.'), issue.message);
  const application = applicationSchema.safeParse({
    ...data.application,
    personId: 'pending-person',
    origin,
  });
  if (!application.success)
    for (const issue of application.error.issues)
      add('application', issue.path.join('.'), issue.message);
  const salaryExpected = data.salaryTerms
    ? salaryTermsInconsistency(data.salaryTerms)
    : null;
  if (salaryExpected !== null)
    add(
      'application',
      'monthlySalaryCents',
      salaryTermsMessage(salaryExpected)
    );
  if (origin === 'ipa') {
    for (const field of ['ipaExpiry'] as const)
      if (!data.application[field]?.trim())
        add('application', field, `Reviewed IPA ${field} is required.`);
  }
  const incompleteSource = !sourceFileRetained;
  const missingReference =
    origin === 'ipa' && !data.application.reference?.trim();
  for (const key of [
    incompleteSource ? 'sourceDocument' : '',
    missingReference ? 'reference' : '',
  ].filter(Boolean)) {
    const item = data.checklist.find((candidate) => candidate.key === key);
    if (item?.status !== 'deferred' || !item.notes?.trim())
      add(
        'checklist',
        key,
        `${key} must be supplied or explicitly deferred with a reason.`
      );
  }
  for (const key of ['dob', 'passportExpiry', 'education'] as const) {
    if (key !== 'education' && data.person[key]?.trim()) continue;
    const item = data.checklist.find((candidate) => candidate.key === key);
    const deferred = item?.status === 'deferred' && !!item.notes?.trim();
    const educationReviewed =
      key === 'education' &&
      ['done', 'not_applicable'].includes(item?.status ?? '') &&
      !!item?.notes?.trim();
    if (!deferred && !educationReviewed)
      add(
        'checklist',
        key,
        `${key} must be supplied or explicitly deferred with a reason.`
      );
  }
  for (const item of data.checklist) {
    // Upgraded drafts keep their historical checklist semantics; new drafts
    // opt into the profile follow-up guard independently of policy version.
    if (!legacyPolicy && item.key.startsWith('profile_')) {
      const field = item.key.slice('profile_'.length);
      const known = configurableOnboardingFields.includes(
        field as (typeof configurableOnboardingFields)[number]
      );
      if (
        !known ||
        policy.rules[field as (typeof configurableOnboardingFields)[number]] !==
          'deferrable' ||
        data.person[
          field as (typeof configurableOnboardingFields)[number]
        ]?.trim() ||
        !['pending', 'deferred'].includes(item.status)
      )
        add(
          'checklist',
          item.key,
          'Invalid profile follow-up for the draft policy.'
        );
    }
    if (item.status === 'pending')
      add('checklist', item.key, `${item.title} has not been reviewed.`);
    if (
      ['deferred', 'not_applicable'].includes(item.status) &&
      !item.notes?.trim()
    )
      add('checklist', item.key, `${item.title} requires a reason.`);
  }
  if (!data.review.identityConfirmed)
    add(
      'identity',
      'identityConfirmed',
      'Confirm the identity fields against the source.'
    );
  if (!data.review.applicationConfirmed)
    add(
      'application',
      'applicationConfirmed',
      'Confirm employer and application information.'
    );
  if (!data.review.checklistConfirmed)
    add(
      'checklist',
      'checklistConfirmed',
      'Confirm reviewed and deferred checklist items.'
    );
  return { ready: issues.length === 0, issues };
}
function view(row: HrOnboardingDraft): OnboardingView {
  const { dataJson, ...rest } = row;
  const data = draftDataSchema.parse(JSON.parse(dataJson));
  return {
    ...rest,
    draftId: row.id,
    data,
    readiness: onboardingReadiness(
      row.origin,
      data,
      !!row.sourceFileId,
      parsePolicy(row.policyJson),
      row.profileGuardVersion === 0
    ),
    policy: parsePolicy(row.policyJson),
    sourceFileRetained: !!row.sourceFileId,
  };
}
async function enrichedView(row: HrOnboardingDraft) {
  const output = view(row);
  const [file] = row.sourceFileId
    ? await db()
        .select({
          id: hrOnboardingFile.id,
          filename: hrOnboardingFile.filename,
          mime: hrOnboardingFile.mime,
          size: hrOnboardingFile.size,
          kind: hrOnboardingFile.kind,
        })
        .from(hrOnboardingFile)
        .where(
          and(
            eq(hrOnboardingFile.id, row.sourceFileId),
            eq(hrOnboardingFile.companyId, row.companyId),
            eq(hrOnboardingFile.draftId, row.id)
          )
        )
    : [];
  const [secondary] = row.secondarySourceFileId
    ? await db()
        .select({
          id: hrOnboardingFile.id,
          filename: hrOnboardingFile.filename,
          mime: hrOnboardingFile.mime,
          size: hrOnboardingFile.size,
          kind: hrOnboardingFile.kind,
        })
        .from(hrOnboardingFile)
        .where(
          and(
            eq(hrOnboardingFile.id, row.secondarySourceFileId),
            eq(hrOnboardingFile.companyId, row.companyId),
            eq(hrOnboardingFile.draftId, row.id)
          )
        )
    : [];
  return {
    ...output,
    sourceFile: file ?? null,
    secondarySourceFile: secondary ?? null,
  };
}
/** Do not return personal or document metadata after the actor loses access mid-read. */
async function authorizedView(ctx: HrContext, row: HrOnboardingDraft) {
  const result = await enrichedView(row);
  await assertCurrentContext(ctx);
  return result;
}
export async function getOnboardingDrafts(ctx: HrContext) {
  if (
    !ctx.permissions.includes('person.write') ||
    !ctx.permissions.includes('application.write')
  )
    return [];
  const current = await freshContext(ctx);
  const rows: HrOnboardingDraft[] = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(
      and(
        eq(hrOnboardingDraft.companyId, current.companyId),
        eq(hrOnboardingDraft.status, 'draft')
      )
    )
    .orderBy(desc(hrOnboardingDraft.updatedAt));
  const result = rows.map((row) => ({
    id: row.id,
    origin: row.origin,
    step: row.step,
    version: row.version,
    name: view(row).data.person.fullName || '',
    updatedAt: row.updatedAt,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
  }));
  await assertCurrentContext(current);
  return result;
}

function draftGuard(ctx: HrContext, row: HrOnboardingDraft, version: number) {
  return guard({
    table: hrMembership,
    column: 'id',
    where: eq(hrMembership.id, ctx.membershipId),
    require: sql`exists (select 1 from ${hrOnboardingDraft} where ${hrOnboardingDraft.id} = ${row.id} and ${hrOnboardingDraft.companyId} = ${ctx.companyId} and ${hrOnboardingDraft.status} = 'draft' and ${hrOnboardingDraft.version} = ${version})`,
    message: 'Draft changed or was committed. Reload before continuing.',
  });
}

export function onboardingCommand(
  ctx: HrContext,
  action: 'onboarding.list',
  raw: unknown
): Promise<{ drafts: Awaited<ReturnType<typeof getOnboardingDrafts>> }>;
export function onboardingCommand(
  ctx: HrContext,
  action: 'onboarding.get' | 'onboarding.save' | 'onboarding.commit',
  raw: unknown
): Promise<Awaited<ReturnType<typeof enrichedView>>>;
export function onboardingCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
): Promise<
  | Awaited<ReturnType<typeof enrichedView>>
  | { drafts: Awaited<ReturnType<typeof getOnboardingDrafts>> }
>;
export async function onboardingCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  ctx = await freshContext(ctx);
  if (action === 'onboarding.policy.get') {
    const [policy] = await db()
      .select()
      .from(hrOnboardingPolicy)
      .where(eq(hrOnboardingPolicy.companyId, ctx.companyId));
    await assertCurrentContext(ctx);
    return policy
      ? {
          version: policy.version,
          rules: policyRulesSchema.parse(JSON.parse(policy.rulesJson)),
        }
      : { version: 0, rules: {} };
  }
  if (action === 'onboarding.policy.save') {
    if (!['admin', 'hr'].includes(ctx.role))
      throw new HrError('Permission denied', 403);
    const input = z
      .object({
        version: z.number().int().nonnegative(),
        rules: policyRulesSchema,
      })
      .parse(raw);
    const time = Date.now();
    await atomic((q) => [
      permissionGuard(ctx),
      guard({
        table: hrMembership,
        column: 'id',
        where: eq(hrMembership.id, ctx.membershipId),
        require: sql`coalesce((select version from ${hrOnboardingPolicy} where company_id = ${ctx.companyId}), 0) = ${input.version}`,
        message: 'Policy changed. Reload before saving.',
      }),
      q
        .insert(hrOnboardingPolicy)
        .values({
          companyId: ctx.companyId,
          version: input.version + 1,
          rulesJson: JSON.stringify(input.rules),
          updatedBy: ctx.userId,
          updatedAt: time,
        })
        .onConflictDoUpdate({
          target: hrOnboardingPolicy.companyId,
          set: {
            version: input.version + 1,
            rulesJson: JSON.stringify(input.rules),
            updatedBy: ctx.userId,
            updatedAt: time,
          },
        }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'onboarding_policy',
          entityId: ctx.companyId,
          action,
          after: { version: input.version + 1, rules: input.rules },
          reason: 'Configure onboarding fields',
          sensitivity: 'application',
        })
      ),
    ]);
    return { version: input.version + 1, rules: input.rules };
  }
  if (action === 'onboarding.list')
    return { drafts: await getOnboardingDrafts(ctx) };
  if (action === 'onboarding.get') {
    const { id } = z.object({ id: identifier }).parse(raw);
    return authorizedView(ctx, await scoped(ctx, id));
  }
  if (action === 'onboarding.save') {
    const input = z
      .object({
        id: identifier.optional(),
        version: z.number().int().positive().optional(),
        origin: z.enum(['ipa', 'passport']),
        step: z.enum(steps),
        data: draftDataSchema,
      })
      .parse(raw);
    const old = input.id ? await scoped(ctx, input.id) : null;
    if (old && (old.status !== 'draft' || input.version !== old.version))
      throw new HrError(
        'Draft changed or was committed. Reload before continuing.',
        409
      );
    const time = Date.now();
    const [currentPolicy] = old
      ? []
      : await db()
          .select()
          .from(hrOnboardingPolicy)
          .where(eq(hrOnboardingPolicy.companyId, ctx.companyId));
    const policy = currentPolicy
      ? {
          version: currentPolicy.version,
          rules: policyRulesSchema.parse(JSON.parse(currentPolicy.rulesJson)),
        }
      : { version: 0, rules: {} };
    const row: HrOnboardingDraft = {
      id: old?.id ?? getUuid(),
      companyId: ctx.companyId,
      origin: input.origin,
      step: input.step,
      status: 'draft',
      dataJson: JSON.stringify(input.data),
      policyJson: old?.policyJson ?? JSON.stringify(policy),
      profileGuardVersion: old?.profileGuardVersion ?? 1,
      sourceFileId: old?.sourceFileId ?? null,
      secondarySourceFileId: old?.secondarySourceFileId ?? null,
      documentId: null,
      secondaryDocumentId: null,
      version: (old?.version ?? 0) + 1,
      personId: null,
      applicationId: null,
      committedAt: null,
      createdBy: old?.createdBy ?? ctx.userId,
      updatedBy: ctx.userId,
      createdAt: old?.createdAt ?? time,
      updatedAt: time,
    };
    await atomic((q) => [
      permissionGuard(ctx),
      old && draftGuard(ctx, old, input.version!),
      !old &&
        guard({
          table: hrMembership,
          column: 'id',
          where: eq(hrMembership.id, ctx.membershipId),
          require: sql`coalesce((select version from ${hrOnboardingPolicy} where company_id = ${ctx.companyId}), 0) = ${policy.version}`,
          message: 'Policy changed. Reload before creating draft.',
        }),
      old
        ? q
            .update(hrOnboardingDraft)
            .set(row)
            .where(eq(hrOnboardingDraft.id, row.id))
        : q.insert(hrOnboardingDraft).values(row),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'onboarding',
          entityId: row.id,
          action,
          before: old ? view(old) : null,
          after: view(row),
          reason: 'Save incomplete onboarding for review',
          sensitivity: 'application',
        })
      ),
    ]);
    return authorizedView(ctx, row);
  }
  if (action !== 'onboarding.commit')
    throw new HrError('Unknown onboarding action');
  const input = z
    .object({
      id: identifier,
      version: z.number().int().positive(),
      existingPerson: z
        .object({
          id: identifier,
          version: z.number().int().positive(),
          identityConfirmed: z.literal(true),
          reason: z.string().trim().min(5).max(1000),
        })
        .strict()
        .optional(),
    })
    .strict()
    .parse(raw);
  const draft = await scoped(ctx, input.id);
  if (draft.status === 'committed') {
    if (input.existingPerson && draft.personId !== input.existingPerson.id)
      throw new HrError('This draft was committed to another person.', 409);
    return authorizedView(ctx, draft);
  }
  if (draft.version !== input.version)
    throw new HrError('Draft changed. Reload before continuing.', 409);
  if (draft.secondarySourceFileId && !view(draft).data.ipaReview)
    throw new HrError(
      'Two-source IPA review is not yet available; preserve the draft and review both originals before committing.',
      409
    );
  const result = view(draft);
  if (!result.readiness.ready)
    throw new HrError(
      `Complete onboarding review: ${result.readiness.issues.map((issue) => issue.message).join(' ')}`
    );
  assertPermission(ctx, 'record.write');
  assertPermission(ctx, 'task.write');
  const data = result.data;
  const [sourceFile] = draft.sourceFileId
    ? await db()
        .select()
        .from(hrOnboardingFile)
        .where(
          and(
            eq(hrOnboardingFile.id, draft.sourceFileId),
            eq(hrOnboardingFile.companyId, ctx.companyId),
            eq(hrOnboardingFile.draftId, draft.id)
          )
        )
    : [];
  if (draft.sourceFileId && !sourceFile)
    throw new HrError(
      'Original source document is unavailable. Review the draft.'
    );
  const [secondarySource] = draft.secondarySourceFileId
    ? await db()
        .select()
        .from(hrOnboardingFile)
        .where(
          and(
            eq(hrOnboardingFile.id, draft.secondarySourceFileId),
            eq(hrOnboardingFile.companyId, ctx.companyId),
            eq(hrOnboardingFile.draftId, draft.id)
          )
        )
    : [];
  if (draft.secondarySourceFileId && !secondarySource)
    throw new HrError(
      'Second source document is unavailable. Review the draft.'
    );
  if (data.ipaReview && !secondarySource)
    throw new HrError(
      'Two-source IPA review requires both retained originals.',
      409
    );
  if (sourceFile) assertPermission(ctx, 'documents.write');
  if (sourceFile) await readVerifiedOnboardingSource(sourceFile);
  if (secondarySource) await readVerifiedOnboardingSource(secondarySource);
  if (secondarySource) {
    if (!sourceFile || !data.ipaReview || draft.origin !== 'ipa')
      throw new HrError('Two-source IPA review is incomplete.', 409);
    const errors = await verifyRetainedDualIpa({
      primary: sourceFile,
      secondary: secondarySource,
      review: data.ipaReview,
      final: {
        fullName: data.person.fullName,
        passportNumber: data.person.passportNumber,
        fin: data.person.fin,
        basicSalaryCents: data.salaryTerms?.basicSalaryCents ?? undefined,
        fixedAllowanceCents: data.salaryTerms?.fixedAllowanceCents ?? undefined,
        monthlySalaryCents: data.salaryTerms?.monthlySalaryCents ?? undefined,
        housingDeductionCents:
          data.salaryTerms?.housingDeductionCents ?? undefined,
        otherDeductionCents: data.salaryTerms?.otherDeductionCents ?? undefined,
        otRateCents: data.salaryTerms?.otRateCents ?? undefined,
        dailyRateCents: data.salaryTerms?.dailyRateCents ?? undefined,
        levyCents: data.salaryTerms?.levyCents ?? undefined,
        weeklyHours: data.salaryTerms?.weeklyHours ?? undefined,
        workingDays: data.salaryTerms?.workingDays ?? undefined,
        industry: data.salaryTerms?.industry ?? undefined,
        sbReference: data.salaryTerms?.sbReference ?? undefined,
        housingProvided: data.salaryTerms?.housingProvided ?? undefined,
        cpfNumber: data.application.cpfNumber,
      },
    });
    if (errors.length)
      throw new HrError(
        'Two-source IPA review is incomplete or no longer matches the originals.',
        409
      );
  }
  if (
    sourceFile &&
    (draft.origin === 'ipa'
      ? !['ipa_worker', 'ipa_employer', 'ipa_unknown'].includes(sourceFile.kind)
      : sourceFile.kind !== 'passport')
  )
    throw new HrError(
      'Source document type does not match the onboarding origin.'
    );
  const time = Date.now(),
    today = singaporeToday();
  const common = {
    companyId: ctx.companyId,
    version: 1,
    createdAt: time,
    updatedAt: time,
  };
  const reviewedPerson = {
    ...common,
    id: getUuid(),
    ...personSchema.parse({ ...data.person, origin: draft.origin }),
    createdBy: ctx.userId,
  };
  const [selectedPerson] = input.existingPerson
    ? await db()
        .select()
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.id, input.existingPerson.id),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
    : [];
  if (input.existingPerson && !selectedPerson)
    throw new HrError('Person not found in this company.', 404);
  if (selectedPerson) {
    if (selectedPerson.version !== input.existingPerson!.version)
      throw new HrError(
        'Person changed. Reload and review identity again.',
        409
      );
    const clean = (value: string | null | undefined) =>
      (value ?? '').trim().toUpperCase();
    const pairs = [
      [
        clean(reviewedPerson.passportNumber),
        clean(selectedPerson.passportNumber),
      ],
      [clean(reviewedPerson.fin), clean(selectedPerson.fin)],
    ];
    if (
      !pairs.some(([a, b]) => !!a && !!b && a === b) ||
      pairs.some(([a, b]) => !!a && !!b && a !== b)
    )
      throw new HrError(
        'Identity numbers do not confirm the selected person.',
        409
      );
    if (
      reviewedPerson.personnelCode &&
      clean(reviewedPerson.personnelCode) !==
        clean(selectedPerson.personnelCode)
    )
      throw new HrError(
        'Personnel code does not match the selected person.',
        409
      );
  }
  // The selected profile is never changed. Reviewed values remain in the
  // original draft and, for an IPA, in the immutable submission snapshot.
  const person = selectedPerson ?? reviewedPerson;
  // The onboarding path creates a person directly, so enforce the same
  // company-scoped identifier rule as the personnel form before committing.
  const personnelCode = person.personnelCode.trim().toUpperCase();
  const codeSnapshot = personnelCode
    ? await readPersonnelCodeSnapshot(ctx.companyId, selectedPerson?.id ?? '')
    : null;
  const [identityClash] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        sql`${hrPerson.id} <> ${selectedPerson?.id ?? ''}`,
        sql`((${reviewedPerson.passportNumber} is not null and upper(trim(${hrPerson.passportNumber}, ${identityTrimCharacters})) = ${reviewedPerson.passportNumber}) or (${reviewedPerson.fin} is not null and upper(trim(${hrPerson.fin}, ${identityTrimCharacters})) = ${reviewedPerson.fin}))`
      )
    );
  if (identityClash)
    throw new HrError(
      'A person with this passport or FIN already exists. Open the existing profile instead.',
      409
    );
  if (personnelCode) {
    if (codeSnapshot!.codes.includes(personnelCode))
      throw new HrError(
        'This personnel code is already used by another person.',
        409
      );
    const [existingPerson] = await db()
      .select({ id: hrPerson.id })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          sql`${hrPerson.id} <> ${selectedPerson?.id ?? ''}`,
          sql`upper(trim(${hrPerson.personnelCode}, ${identityTrimCharacters})) = ${personnelCode}`
        )
      );
    const [existingLogin] = await db()
      .select({ id: hrEmployeeLogin.id })
      .from(hrEmployeeLogin)
      .where(
        and(
          eq(hrEmployeeLogin.companyId, ctx.companyId),
          sql`${hrEmployeeLogin.personId} <> ${selectedPerson?.id ?? ''}`,
          eq(hrEmployeeLogin.employeeNumber, personnelCode)
        )
      );
    if (existingPerson || existingLogin)
      throw new HrError(
        'This personnel code is already used by another person.',
        409
      );
  }
  const appInput = applicationSchema.parse({
    ...data.application,
    personId: person.id,
    origin: draft.origin,
  });
  await requireMember(ctx, appInput.assigneeUserId, [
    'admin',
    'hr',
    'caseworker',
  ]);
  const application = {
    ...common,
    id: getUuid(),
    ...appInput,
    status: draft.origin === 'ipa' ? 'ipa_approved' : 'draft',
    createdBy: ctx.userId,
    snapshotJson: null as string | null,
  };
  const recordCommon = {
    ...common,
    personId: person.id,
    applicationId: application.id,
  };
  const records: (typeof hrRecord.$inferInsert)[] = [
    {
      ...recordCommon,
      id: getUuid(),
      kind: 'passport',
      title: 'Passport reviewed during onboarding',
      reference: reviewedPerson.passportNumber ?? '',
      endOn: reviewedPerson.passportExpiry,
      detailsJson: JSON.stringify({
        onboardingDraftId: draft.id,
        review: 'manually_confirmed',
      }),
    },
  ];
  // The IPA lives on the application (reference, expiry, frozen snapshot)
  // and the archived document. An 'onboard' record is reserved for the real
  // onboarding booking, so none is invented from the IPA here.
  if (data.salaryTerms)
    records.push({
      ...recordCommon,
      id: getUuid(),
      kind: 'salary_terms',
      title: 'Declared application salary terms',
      amountCents: data.salaryTerms.basicSalaryCents ?? null,
      detailsJson: JSON.stringify({
        ...data.salaryTerms,
        onboardingDraftId: draft.id,
      }),
    });
  const tasks: (typeof hrTask.$inferInsert)[] = data.checklist.map((item) => ({
    ...recordCommon,
    id: getUuid(),
    ...(draft.profileGuardVersion > 0 && item.key.startsWith('profile_')
      ? {
          onboardingDraftId: draft.id,
          onboardingProfileField: item.key.slice('profile_'.length),
        }
      : {}),
    title:
      draft.profileGuardVersion > 0 && item.key.startsWith('profile_')
        ? `Follow up: ${profileFollowUpLabels[item.key.slice('profile_'.length) as keyof typeof profileFollowUpLabels]} [${item.key}]`
        : item.title,
    status:
      item.status === 'deferred'
        ? 'todo'
        : item.status === 'not_applicable'
          ? 'not_applicable'
          : 'done',
    completedOn: item.status === 'done' ? today : null,
    notes:
      draft.profileGuardVersion > 0 && item.key.startsWith('profile_')
        ? (item.notes ?? '')
        : `${item.notes ?? ''}${item.status === 'deferred' ? '\nDeferred during onboarding; follow up required.' : ''}`,
    assigneeUserId: application.assigneeUserId,
  }));
  // A filename is metadata, never evidence that the original file was archived.
  if (
    !sourceFile &&
    data.source.filename &&
    !data.checklist.some((item) => item.key === 'sourceDocument')
  )
    tasks.push({
      ...recordCommon,
      id: getUuid(),
      title: 'Archive original onboarding document',
      status: 'todo',
      notes: `Reselect and upload ${data.source.filename}; the saved draft contains fields only.`,
      assigneeUserId: application.assigneeUserId,
    });
  if (draft.origin === 'ipa')
    application.snapshotJson = JSON.stringify({
      person,
      ...(selectedPerson
        ? {
            reviewedPerson: personSchema.parse({
              ...data.person,
              origin: draft.origin,
            }),
            existingPersonLink: {
              reason: input.existingPerson!.reason,
              confirmedBy: ctx.userId,
            },
          }
        : {}),
      application: {
        ...application,
        cpfNumber: data.application.cpfNumber ?? '',
        snapshotJson: undefined,
      },
      records,
      source: 'ipa_import_review',
      ...(data.ipaReview ? { ipaReview: data.ipaReview } : {}),
      onboardingDraftId: draft.id,
      capturedAt: time,
      capturedBy: ctx.userId,
    });
  const committed = {
    ...draft,
    version: draft.version + 1,
    status: 'committed',
    personId: person.id,
    applicationId: application.id,
    committedAt: time,
    updatedAt: time,
    updatedBy: ctx.userId,
    documentId: sourceFile ? getUuid() : null,
    secondaryDocumentId: secondarySource ? getUuid() : null,
  };
  const document = sourceFile
    ? {
        ...common,
        id: committed.documentId!,
        personId: person.id,
        applicationId: application.id,
        kind: sourceFile.kind,
        filename: sourceFile.filename,
        mime: sourceFile.mime,
        size: sourceFile.size,
        sha256: sourceFile.sha256,
        storageKey: sourceFile.storageKey,
        expiresOn:
          draft.origin === 'ipa'
            ? application.ipaExpiry
            : reviewedPerson.passportExpiry,
        sourceType: null,
        sourceId: null,
        createdBy: ctx.userId,
      }
    : null;
  const secondaryDocument = secondarySource
    ? {
        ...common,
        id: committed.secondaryDocumentId!,
        personId: person.id,
        applicationId: application.id,
        kind: secondarySource.kind,
        filename: secondarySource.filename,
        mime: secondarySource.mime,
        size: secondarySource.size,
        sha256: secondarySource.sha256,
        storageKey: secondarySource.storageKey,
        expiresOn: application.ipaExpiry,
        sourceType: null,
        sourceId: null,
        createdBy: ctx.userId,
      }
    : null;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      draftGuard(ctx, draft, input.version),
      selectedPerson &&
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`exists (select 1 from ${hrPerson} where ${hrPerson.id} = ${selectedPerson.id} and ${hrPerson.companyId} = ${ctx.companyId} and ${hrPerson.version} = ${input.existingPerson!.version})`,
          message: 'Person changed. Reload and review identity again.',
        }),
      sourceFile &&
        guard({
          table: hrMembership,
          column: 'createdAt',
          where: eq(hrMembership.id, ctx.membershipId),
          require: sql`exists (select 1 from ${hrOnboardingFile} where ${hrOnboardingFile.id} = ${sourceFile.id} and ${hrOnboardingFile.companyId} = ${ctx.companyId} and ${hrOnboardingFile.draftId} = ${draft.id} and ${hrOnboardingFile.storageKey} = ${sourceFile.storageKey} and ${hrOnboardingFile.sha256} = ${sourceFile.sha256} and ${hrOnboardingFile.size} = ${sourceFile.size} and ${hrOnboardingFile.mime} = ${sourceFile.mime} and ${hrOnboardingFile.kind} = ${sourceFile.kind} and ${hrOnboardingFile.filename} = ${sourceFile.filename} and ${hrOnboardingFile.createdBy} = ${sourceFile.createdBy} and ${hrOnboardingFile.createdAt} = ${sourceFile.createdAt})`,
          message: 'Source document changed. Reload the draft.',
        }),
      secondarySource &&
        guard({
          table: hrMembership,
          column: 'updatedAt',
          where: eq(hrMembership.id, ctx.membershipId),
          require: sql`exists (select 1 from ${hrOnboardingFile} where ${hrOnboardingFile.id} = ${secondarySource.id} and ${hrOnboardingFile.companyId} = ${ctx.companyId} and ${hrOnboardingFile.draftId} = ${draft.id} and ${hrOnboardingFile.storageKey} = ${secondarySource.storageKey} and ${hrOnboardingFile.sha256} = ${secondarySource.sha256} and ${hrOnboardingFile.size} = ${secondarySource.size} and ${hrOnboardingFile.mime} = ${secondarySource.mime} and ${hrOnboardingFile.kind} = ${secondarySource.kind} and ${hrOnboardingFile.filename} = ${secondarySource.filename} and ${hrOnboardingFile.createdBy} = ${secondarySource.createdBy} and ${hrOnboardingFile.createdAt} = ${secondarySource.createdAt})`,
          message: 'Second source document changed. Reload the draft.',
        }),
      application.assigneeUserId &&
        guard({
          table: hrMembership,
          column: 'id',
          where: eq(hrMembership.id, ctx.membershipId),
          require: sql`exists (select 1 from ${hrMembership} where ${hrMembership.companyId} = ${ctx.companyId} and ${hrMembership.userId} = ${application.assigneeUserId} and ${hrMembership.active} = 1 and ${hrMembership.role} in ('admin','hr','caseworker'))`,
          message: 'Application assignee changed. Review the draft.',
        }),
      guard({
        table: hrMembership,
        // Other draft/source guards use id. A distinct non-null column allows
        // the atomic batch to report this guard without guessing after rollback.
        column: 'version',
        where: eq(hrMembership.id, ctx.membershipId),
        require: sql`not exists (select 1 from ${hrPerson} where ${hrPerson.companyId} = ${ctx.companyId} and ${hrPerson.id} <> ${selectedPerson?.id ?? ''} and ((${reviewedPerson.passportNumber} is not null and upper(trim(${hrPerson.passportNumber}, ${identityTrimCharacters})) = ${reviewedPerson.passportNumber}) or (${reviewedPerson.fin} is not null and upper(trim(${hrPerson.fin}, ${identityTrimCharacters})) = ${reviewedPerson.fin})))`,
        message:
          'A person with this passport or FIN already exists. Open the existing profile instead.',
      }),
      personnelCode &&
        guard({
          table: hrMembership,
          column: 'role',
          where: eq(hrMembership.id, ctx.membershipId),
          require: sql`${personnelCodeSnapshot(ctx.companyId, selectedPerson?.id ?? '')} = ${codeSnapshot!.snapshot} and not exists (select 1 from ${hrEmployeeLogin} where ${hrEmployeeLogin.companyId} = ${ctx.companyId} and ${hrEmployeeLogin.personId} <> ${selectedPerson?.id ?? ''} and ${hrEmployeeLogin.employeeNumber} = ${personnelCode})`,
          message: 'Record changed. Reload before saving.',
        }),
      !selectedPerson && q.insert(hrPerson).values(person),
      q.insert(hrApplication).values(application),
      q.insert(hrRecord).values(records),
      tasks.length && q.insert(hrTask).values(tasks),
      document && q.insert(hrDocument).values(document),
      secondaryDocument && q.insert(hrDocument).values(secondaryDocument),
      application.snapshotJson &&
        q.insert(hrApplicationSnapshot).values({
          id: getUuid(),
          companyId: ctx.companyId,
          personId: person.id,
          applicationId: application.id,
          snapshotJson: application.snapshotJson,
          createdBy: ctx.userId,
          createdAt: time,
        }),
      q
        .update(hrOnboardingDraft)
        .set(committed)
        .where(eq(hrOnboardingDraft.id, draft.id)),
      q.insert(hrTimeline).values([
        auditEvent(ctx, {
          personId: person.id,
          category: 'profile',
          eventType: selectedPerson
            ? 'person_onboarding_linked'
            : 'person_created',
          title: selectedPerson
            ? 'Reviewed onboarding linked to existing person'
            : 'Person created from reviewed onboarding',
          occurredOn: today,
          sourceType: 'person',
          sourceId: person.id,
          details: {
            onboardingDraftId: draft.id,
            ...(selectedPerson ? { reason: input.existingPerson!.reason } : {}),
          },
          sensitivity: 'person',
        }),
        auditEvent(ctx, {
          personId: person.id,
          category: 'application',
          eventType:
            draft.origin === 'ipa' ? 'ipa_imported' : 'application_created',
          title:
            draft.origin === 'ipa'
              ? 'IPA-first application created'
              : 'Passport-first application opened',
          occurredOn: today,
          sourceType: 'application',
          sourceId: application.id,
          details: { onboardingDraftId: draft.id },
          sensitivity: 'application',
        }),
      ]),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: person.id,
          entityType: 'onboarding',
          entityId: draft.id,
          action,
          before: result,
          after: {
            draft: view(committed),
            person,
            application,
            records,
            tasks,
          },
          reason: selectedPerson
            ? input.existingPerson!.reason
            : 'Manual review confirmed; create records atomically',
          sensitivity: 'application',
        })
      ),
      document &&
        q.insert(hrAuditLog).values(
          auditLogValues(ctx, {
            personId: person.id,
            entityType: 'document',
            entityId: document.id,
            action: 'document.archived_from_onboarding',
            after: { ...document, storageKey: undefined },
            reason:
              'Preserve reviewed source file when onboarding is committed',
            sensitivity: 'document',
          })
        ),
      secondaryDocument &&
        q.insert(hrAuditLog).values(
          auditLogValues(ctx, {
            personId: person.id,
            entityType: 'document',
            entityId: secondaryDocument.id,
            action: 'document.archived_from_onboarding',
            after: { ...secondaryDocument, storageKey: undefined },
            reason: 'Preserve second reviewed IPA source',
            sensitivity: 'document',
          })
        ),
      document &&
        q.insert(hrTimeline).values(
          auditEvent(ctx, {
            personId: person.id,
            category: 'document',
            eventType: 'document_uploaded',
            title: 'Reviewed source document archived',
            occurredOn: today,
            sourceType: 'document',
            sourceId: document.id,
            details: {
              filename: document.filename,
              onboardingDraftId: draft.id,
            },
            sensitivity: 'document',
          })
        ),
    ]);
  } catch (error) {
    // Concurrent repeated final clicks return the same committed result, without duplicate domain/audit rows.
    const after = await scoped(ctx, draft.id);
    if (after.status === 'committed') {
      if (input.existingPerson && after.personId !== input.existingPerson.id)
        throw new HrError('This draft was committed to another person.', 409);
      return authorizedView(ctx, after);
    }
    throw error;
  }
  return authorizedView(ctx, committed);
}
