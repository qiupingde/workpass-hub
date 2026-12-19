import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployeeLogin,
  hrEmployment,
  hrMembership,
  hrPerson,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { user } from '@/config/db/schema';
import {
  canGrantRole,
  HR_ROLES,
  permissionsForRole,
  type HrRole,
} from '@/config/hr/permissions';
import {
  APPLICATION_STATUSES,
  RECORD_KINDS,
  type HrContext,
  type HrWorkspace,
} from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { RENEWABLE_RECORD_KINDS, supersededRecordId } from '@/lib/hr-deadlines';

import { faceRetirementSteps } from '../face/retention';
import { assessIdentity } from '../ipa-identity';
import { parseSalaryTermsDetails } from '../salary-terms';
import { applicationSnapshot } from './application-lifecycle';
import { auditEvent, auditLogValues } from './audit';
import { scopedCompany } from './company';
import {
  assertPermission,
  HrError,
  now,
  permissionGuard,
  requireApplication,
  requireMember,
  requirePerson,
  requireSite,
  scoped,
  singaporeToday,
} from './context';
import { identityTrimCharacters } from './identity-normalization';
import {
  expectedVersion,
  relationships,
  save,
  unchanged,
  versionGuard,
} from './persistence';
import {
  personnelCodeSnapshot,
  readPersonnelCodeSnapshot,
} from './personnel-code-snapshot';
import {
  applicationSchema,
  assignmentSchema,
  day,
  employmentSchema,
  personSchema,
  recordSchema,
  required,
  siteSchema,
  taskSchema,
  text,
} from './schemas';
import { isAllowedApplicationTransition } from './transitions';

export async function personnelCommands(
  ctx: HrContext,
  action: string,
  input: unknown
) {
  const data = z.record(z.string(), z.unknown()).parse(input);
  const id = typeof data.id === 'string' ? data.id : null;
  const reason =
    typeof (data.changeReason ?? data.reason) === 'string'
      ? text(4000).parse(data.changeReason ?? data.reason)
      : '';
  const persist = (
    table: any,
    p: any,
    old: any,
    event: any,
    extra?: (q: any, id: string) => AtomicStep[]
  ) => save(ctx, table, p, old, event, extra, { action, reason });
  const eventDate =
    typeof data.occurredOn === 'string'
      ? day.parse(data.occurredOn)
      : singaporeToday();
  if (action === 'person.tags.save') {
    assertPermission(ctx, 'tag.write');
    assertPermission(ctx, 'person.write');
    const p = z
      .object({
        personId: required(),
        version: z.number().int().positive(),
        tagIds: z
          .array(required())
          .max(50)
          .refine(
            (ids) => new Set(ids).size === ids.length,
            'Duplicate categories'
          ),
      })
      .parse(data);
    const person = await requirePerson(ctx, p.personId);
    expectedVersion(p, person);
    const links = await db()
      .select()
      .from(hrPersonTag)
      .where(
        and(
          eq(hrPersonTag.companyId, ctx.companyId),
          eq(hrPersonTag.personId, p.personId)
        )
      );
    const activeIds = new Set<string>(
      links.filter((r: any) => r.active).map((r: any) => r.tagId)
    );
    const involved = [...new Set([...activeIds, ...p.tagIds])];
    const tags = await Promise.all(
      involved.map((tagId) => scoped(ctx, hrTag, tagId))
    );
    for (const tagId of p.tagIds) {
      const tag = tags.find((t) => t.id === tagId)!;
      if (tag.archived && !activeIds.has(tagId))
        throw new HrError(
          'Archived categories cannot be assigned to new people'
        );
    }
    const before = tags
      .filter((t) => activeIds.has(t.id))
      .map(({ id, name, color, archived }) => ({ id, name, color, archived }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const after = tags
      .filter((t) => p.tagIds.includes(t.id))
      .map(({ id, name, color, archived }) => ({ id, name, color, archived }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const t = now();
    await atomic((q) => [
      permissionGuard(ctx),
      versionGuard(ctx, hrPerson, person),
      ...tags.map((tag) => versionGuard(ctx, hrTag, tag)),
      q
        .update(hrPerson)
        .set({ version: person.version + 1, updatedAt: t })
        .where(
          and(
            eq(hrPerson.id, p.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        ),
      q
        .update(hrPersonTag)
        .set({ active: false, updatedAt: t, updatedBy: ctx.userId })
        .where(
          and(
            eq(hrPersonTag.companyId, ctx.companyId),
            eq(hrPersonTag.personId, p.personId)
          )
        ),
      ...p.tagIds.map((tagId) =>
        q
          .insert(hrPersonTag)
          .values({
            id: getUuid(),
            companyId: ctx.companyId,
            personId: p.personId,
            tagId,
            active: true,
            createdAt: t,
            updatedAt: t,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          })
          .onConflictDoUpdate({
            target: [
              hrPersonTag.companyId,
              hrPersonTag.personId,
              hrPersonTag.tagId,
            ],
            set: { active: true, updatedAt: t, updatedBy: ctx.userId },
          })
      ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: p.personId,
          entityType: 'person',
          entityId: p.personId,
          action,
          before: { tags: before },
          after: { tags: after },
          reason,
          sensitivity: 'tag',
        })
      ),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId: p.personId,
          category: 'profile',
          eventType: 'person_tags_updated',
          title: 'Personnel categories updated',
          occurredOn: eventDate,
          sourceType: 'person',
          sourceId: p.personId,
          details: { before, after, reason },
          sensitivity: 'tag',
        })
      ),
    ]);
    return requirePerson(ctx, p.personId);
  }
  if (action === 'person.save') {
    assertPermission(ctx, 'person.write');
    const old = id ? await scoped(ctx, hrPerson, id) : null;
    expectedVersion(data, old);
    const p = personSchema.parse({ ...old, ...data });
    const profileFields = [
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
    const clearedProfileFields = old
      ? profileFields.filter(
          (field) => !!old[field]?.trim() && !p[field]?.trim()
        )
      : [];
    if (old && clearedProfileFields.length) {
      const [completedFollowUp] = await db()
        .select({ id: hrTask.id })
        .from(hrTask)
        .where(
          and(
            eq(hrTask.companyId, ctx.companyId),
            eq(hrTask.personId, old.id),
            eq(hrTask.status, 'done'),
            sql`${hrTask.onboardingProfileField} in (select value from json_each(${JSON.stringify(clearedProfileFields)}))`
          )
        );
      if (completedFollowUp)
        throw new HrError(
          'Reopen the completed profile follow-up before clearing this field.',
          409
        );
    }
    // A scanned source document (passport) must belong to this profile.
    if (old && data.identityEvidence !== undefined) {
      const evidence = z
        .record(z.string().max(40), z.string().max(200))
        .parse(data.identityEvidence);
      const identity = assessIdentity(old, evidence);
      if (
        identity.status === 'mismatch' &&
        (data.confirmIdentity !== true || !reason)
      )
        throw new HrError(
          `The scanned document does not match this person (${identity.conflicts
            .map((c) => `${c.field}: ${c.stored} → ${c.incoming}`)
            .join('; ')}). Choose the correct person or confirm with a reason.`,
          409
        );
    }
    if (p.personnelCode.trim()) {
      const [taken] = await db()
        .select({ personId: hrEmployeeLogin.personId })
        .from(hrEmployeeLogin)
        .where(
          and(
            eq(hrEmployeeLogin.companyId, ctx.companyId),
            eq(
              hrEmployeeLogin.employeeNumber,
              p.personnelCode.trim().toUpperCase()
            )
          )
        );
      if (taken && taken.personId !== old?.id)
        throw new HrError(
          'This employee number is already issued to another person.',
          409
        );
    }
    // Personnel codes become employee login numbers, so they must be unique
    // per company before any login exists. Legacy duplicates stay editable
    // until their code is changed.
    const code = p.personnelCode.trim().toUpperCase();
    const codeChanged =
      !!code && (!old || code !== old.personnelCode.trim().toUpperCase());
    const passportChanged =
      !!p.passportNumber &&
      (!old || p.passportNumber !== old.passportNumber?.trim().toUpperCase());
    const finChanged =
      !!p.fin && (!old || p.fin !== old.fin?.trim().toUpperCase());
    // Preserve legacy formatting on unrelated edits, as with document numbers.
    if (old && code === old.personnelCode.trim().toUpperCase())
      p.personnelCode = old.personnelCode;
    // Unrelated edits must not normalize legacy identifiers in place: doing so
    // can collide with an existing historical duplicate under the old index.
    if (
      old &&
      p.passportNumber === (old.passportNumber?.trim().toUpperCase() || null)
    )
      p.passportNumber = old.passportNumber;
    if (old && p.fin === (old.fin?.trim().toUpperCase() || null))
      p.fin = old.fin;
    if (passportChanged || finChanged) {
      const [clash] = await db()
        .select({ id: hrPerson.id })
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.companyId, ctx.companyId),
            old ? ne(hrPerson.id, old.id) : undefined,
            sql`((${passportChanged} and upper(trim(${hrPerson.passportNumber}, ${identityTrimCharacters})) = ${p.passportNumber}) or (${finChanged} and upper(trim(${hrPerson.fin}, ${identityTrimCharacters})) = ${p.fin}))`
          )
        );
      if (clash)
        throw new HrError(
          'A person with this passport or FIN already exists. Open the existing profile instead.',
          409
        );
    }
    const codeSnapshot = codeChanged
      ? await readPersonnelCodeSnapshot(ctx.companyId, old?.id ?? '')
      : null;
    if (codeChanged) {
      if (codeSnapshot!.codes.includes(code))
        throw new HrError(
          'This personnel code is already used by another person.',
          409
        );
      const [clash] = await db()
        .select({ id: hrPerson.id })
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.companyId, ctx.companyId),
            sql`upper(trim(${hrPerson.personnelCode}, ${identityTrimCharacters})) = ${code}`,
            old ? ne(hrPerson.id, old.id) : undefined
          )
        );
      if (clash)
        throw new HrError(
          'This personnel code is already used by another person.',
          409
        );
    }
    if (old && p.personnelCode !== old.personnelCode) {
      const [issued] = await db()
        .select({ id: hrEmployeeLogin.id })
        .from(hrEmployeeLogin)
        .where(
          and(
            eq(hrEmployeeLogin.companyId, ctx.companyId),
            eq(hrEmployeeLogin.personId, old.id)
          )
        );
      if (issued)
        throw new HrError(
          'The issued employee number cannot be changed in the personnel form.',
          409
        );
    }
    // Biometric retention: deactivating a person erases their face reference
    // in the same transaction (offboarding, cancelled work permit).
    const retireFace =
      old && old.status !== 'inactive' && p.status === 'inactive'
        ? await faceRetirementSteps(ctx, old.id)
        : undefined;
    return persist(
      hrPerson,
      { ...p, createdBy: old?.createdBy ?? ctx.userId },
      old,
      {
        personId: old?.id ?? '',
        category: 'profile',
        eventType: old ? 'person_updated' : 'person_created',
        title: old ? 'Person profile updated' : 'Person profile created',
        occurredOn: eventDate,
        sourceType: 'person',
        sensitivity: 'person',
      },
      (q, personId) => [
        ...(retireFace ? retireFace(q) : []),
        ...(passportChanged || finChanged
          ? [
              guard({
                table: hrPerson,
                column: 'id',
                where: and(
                  eq(hrPerson.id, personId),
                  eq(hrPerson.companyId, ctx.companyId)
                ),
                require: sql`not exists (select 1 from ${hrPerson} p where p.company_id = ${ctx.companyId} and p.id <> ${personId} and ((${passportChanged} and upper(trim(p.passport_number, ${identityTrimCharacters})) = ${p.passportNumber}) or (${finChanged} and upper(trim(p.fin, ${identityTrimCharacters})) = ${p.fin})))`,
                message:
                  'A person with this passport or FIN already exists. Open the existing profile instead.',
              }),
            ]
          : []),
        ...(clearedProfileFields.length
          ? [
              guard({
                table: hrPerson,
                column: 'id',
                where: and(
                  eq(hrPerson.id, personId),
                  eq(hrPerson.companyId, ctx.companyId)
                ),
                require: sql`not exists (select 1 from ${hrTask} where ${hrTask.companyId} = ${ctx.companyId} and ${hrTask.personId} = ${personId} and ${hrTask.status} = 'done' and ${hrTask.onboardingProfileField} in (select value from json_each(${JSON.stringify(clearedProfileFields)})))`,
                message:
                  'Reopen the completed profile follow-up before clearing this field.',
              }),
            ]
          : []),
        ...(codeChanged
          ? [
              guard({
                table: hrPerson,
                column: 'personnelCode',
                where: and(
                  eq(hrPerson.id, personId),
                  eq(hrPerson.companyId, ctx.companyId)
                ),
                require: sql`${personnelCodeSnapshot(ctx.companyId, personId)} = ${codeSnapshot!.snapshot}`,
                message: 'Record changed. Reload before saving.',
              }),
            ]
          : []),
      ]
    );
  }
  if (action === 'task.save') {
    assertPermission(ctx, 'task.write');
    const old = id ? await scoped(ctx, hrTask, id) : null;
    expectedVersion(data, old);
    for (const key of ['onboardingDraftId', 'onboardingProfileField']) {
      if (data[key] !== undefined && data[key] !== (old?.[key] ?? null))
        throw new HrError('Task origin cannot be changed.', 409);
    }
    if (
      old?.onboardingProfileField &&
      data.title !== undefined &&
      data.title !== old.title
    )
      throw new HrError(
        'The title of an onboarding follow-up cannot be changed.',
        409
      );
    const p = taskSchema.parse({ ...old, ...data });
    await relationships(ctx, p);
    await requireMember(ctx, p.assigneeUserId, ['admin', 'hr', 'caseworker']);
    unchanged(old, p, ['personId', 'applicationId']);
    const profileColumns = {
      chineseName: hrPerson.chineseName,
      profileEmail: hrPerson.profileEmail,
      homeCountryAddress: hrPerson.homeCountryAddress,
      singaporeAddress: hrPerson.singaporeAddress,
      emergencyContactName: hrPerson.emergencyContactName,
      emergencyContactRelationship: hrPerson.emergencyContactRelationship,
      emergencyContactPhone: hrPerson.emergencyContactPhone,
      fatherName: hrPerson.fatherName,
      motherName: hrPerson.motherName,
      previousEmployer: hrPerson.previousEmployer,
    };
    const profileField = old?.onboardingProfileField as
      | keyof typeof profileColumns
      | undefined;
    const completingProfile =
      !!profileField && p.status === 'done' && old.status !== 'done';
    if (profileField && p.status === 'not_applicable')
      throw new HrError(
        'Onboarding follow-up requires the profile field; not applicable is unavailable.',
        409
      );
    const profileColumn = profileField
      ? profileColumns[profileField]
      : undefined;
    if (completingProfile) {
      if (!profileColumn || !old?.onboardingDraftId)
        throw new HrError('Invalid onboarding follow-up origin.', 409);
      const [person] = await db()
        .select({ value: profileColumn })
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.companyId, ctx.companyId),
            eq(hrPerson.id, p.personId)
          )
        );
      if (!person?.value?.trim())
        throw new HrError(
          'Complete the profile field before closing this follow-up.',
          409
        );
    }
    return persist(
      hrTask,
      {
        ...p,
        completedOn:
          p.status === 'done' ? (old?.completedOn ?? eventDate) : null,
      },
      old,
      {
        personId: p.personId,
        category: 'application',
        eventType: p.status === 'done' ? 'task_completed' : 'task_updated',
        title: p.title,
        occurredOn: eventDate,
        sourceType: 'task',
        sensitivity: 'application',
        details: { status: p.status, dueOn: p.dueOn },
      },
      completingProfile
        ? () => [
            guard({
              table: hrPerson,
              column: 'id',
              where: and(
                eq(hrPerson.id, p.personId),
                eq(hrPerson.companyId, ctx.companyId)
              ),
              require: sql`length(trim(${profileColumn})) > 0`,
              message:
                'Complete the profile field before closing this follow-up.',
            }),
          ]
        : undefined
    );
  }
  if (action === 'site.save') {
    assertPermission(ctx, 'site.write');
    const old = id ? await scoped(ctx, hrSite, id) : null;
    expectedVersion(data, old);
    const p = siteSchema.parse({ ...old, ...data });
    const handover = !!old && p.foremanUserId !== old.foremanUserId;
    // Only a newly chosen foreman must be active; a site whose foreman has
    // left stays editable so the foreman can be replaced.
    if (!old || handover)
      await requireMember(ctx, p.foremanUserId, ['foreman', 'admin', 'hr']);
    const effectiveOn =
      data.foremanEffectiveOn === undefined || data.foremanEffectiveOn === ''
        ? singaporeToday()
        : day.parse(data.foremanEffectiveOn);
    // Open assignments that follow the site foreman move to the new foreman
    // from the effective date; the earlier period keeps the old foreman.
    const moving = handover
      ? await db()
          .select()
          .from(hrAssignment)
          .where(
            and(
              eq(hrAssignment.companyId, ctx.companyId),
              eq(hrAssignment.siteId, old.id),
              old.foremanUserId
                ? eq(hrAssignment.foremanUserId, old.foremanUserId)
                : sql`${hrAssignment.foremanUserId} is null`,
              sql`(${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${effectiveOn})`
            )
          )
      : [];
    return persist(hrSite, p, old, null, (q) =>
      handover
        ? [
            ...moving.flatMap((a: any) =>
              foremanHandoverSteps(ctx, q, a, p.foremanUserId, effectiveOn, {
                action,
                reason,
                siteName: p.name,
              })
            ),
            // After the handover no open assignment may still follow the old
            // foreman; one created concurrently would otherwise be missed.
            guard({
              table: hrSite,
              column: 'id',
              where: and(
                eq(hrSite.id, old.id),
                eq(hrSite.companyId, ctx.companyId)
              ),
              require: sql`not exists (select 1 from ${hrAssignment} a where a.company_id = ${ctx.companyId} and a.site_id = ${old.id} and ${
                old.foremanUserId
                  ? sql`a.foreman_user_id = ${old.foremanUserId}`
                  : sql`a.foreman_user_id is null`
              } and (a.end_on is null or a.end_on >= ${effectiveOn}))`,
              message: 'Record changed. Reload before saving.',
            }),
          ]
        : []
    );
  }
  if (action === 'assignment.save') {
    assertPermission(ctx, 'site.write');
    const old = id ? await scoped(ctx, hrAssignment, id) : null;
    expectedVersion(data, old);
    const p = assignmentSchema.parse({ ...old, ...data });
    await requirePerson(ctx, p.personId);
    const site = await requireSite(ctx, p.siteId);
    const fromSite = !old && !p.foremanUserId;
    p.foremanUserId = p.foremanUserId ?? site.foremanUserId;
    unchanged(old, p, ['personId', 'siteId', 'foremanUserId', 'startOn']);
    // The foreman is fixed after creation, so only a new assignment checks it;
    // ending an assignment of a foreman who has since left must still work.
    if (!old)
      await requireMember(ctx, p.foremanUserId, ['foreman', 'admin', 'hr']);
    return persist(
      hrAssignment,
      p,
      old,
      {
        personId: p.personId,
        category: 'employment',
        eventType: old ? 'assignment_updated' : 'site_assigned',
        title: `Site assignment: ${site.name}`,
        occurredOn: p.startOn,
        sourceType: 'assignment',
        sensitivity: 'time',
        details: { siteId: p.siteId, startOn: p.startOn, endOn: p.endOn },
      },
      () =>
        fromSite
          ? [versionGuard(ctx, hrSite, site)]
          : old && p.endOn
            ? [
                guard({
                  table: hrAssignment,
                  column: 'companyId',
                  where: eq(hrAssignment.id, old.id),
                  require: sql`not exists (select 1 from ${hrTimesheet} where ${hrTimesheet.companyId} = ${ctx.companyId} and ${hrTimesheet.personId} = ${p.personId} and ${hrTimesheet.siteId} = ${p.siteId} and ${hrTimesheet.date} >= ${old.startOn} and (${old.endOn} is null or ${hrTimesheet.date} <= ${old.endOn}) and ${hrTimesheet.date} > ${p.endOn})`,
                  message:
                    'Assignment dates cannot exclude already recorded work. Preserve the historical assignment.',
                }),
              ]
            : []
    );
  }
  if (action === 'employment.save') {
    assertPermission(ctx, 'employment.write');
    const old = id ? await scoped(ctx, hrEmployment, id) : null;
    expectedVersion(data, old);
    const p = employmentSchema.parse({ ...old, ...data });
    await relationships(ctx, p);
    unchanged(old, p, ['personId', 'applicationId']);
    return persist(hrEmployment, p, old, {
      personId: p.personId,
      category: 'employment',
      eventType:
        p.status === 'ended' ? 'employment_ended' : 'employment_updated',
      title: `Employment: ${p.employerName}`,
      occurredOn: p.status === 'ended' ? p.endOn! : p.startOn,
      sourceType: 'employment',
      sensitivity: 'person',
      details: { status: p.status, startOn: p.startOn, endOn: p.endOn },
    });
  }
  if (action === 'record.save') {
    assertPermission(ctx, 'record.write');
    const old = id ? await scoped(ctx, hrRecord, id) : null;
    expectedVersion(data, old);
    const p = recordSchema.parse({ ...old, ...data });
    if (p.kind === 'work_history' && !p.issuer && (!old || old.issuer))
      throw new HrError('Previous employment requires an employer.');
    await relationships(ctx, p);
    unchanged(old, p, ['personId', 'kind', 'applicationId']);
    // Late salary information is a separate record, never a rewrite of a submission snapshot.
    let guardFirstSalary = false;
    if (p.kind === 'salary_terms') {
      assertPermission(ctx, 'application.write');
      if (!p.applicationId)
        throw new HrError('Declared salary terms require an application');
      // Same rules as onboarding and the IPA import: integer, non-negative
      // cents and a monthly salary that matches its declared components.
      const terms = parseSalaryTermsDetails(JSON.parse(p.detailsJson));
      const basic = terms.basicSalaryCents;
      if (p.amountCents != null && basic != null && basic !== p.amountCents)
        throw new HrError(
          'The record amount must equal the declared basic salary.'
        );
      const application = await requireApplication(
        ctx,
        p.applicationId,
        p.personId
      );
      if (application.status !== 'draft') {
        if (old && !reason) throw new HrError('A reason is required');
        if (!old) {
          const [existing] = await db()
            .select({ id: hrRecord.id })
            .from(hrRecord)
            .where(
              and(
                eq(hrRecord.companyId, ctx.companyId),
                eq(hrRecord.applicationId, application.id),
                eq(hrRecord.kind, 'salary_terms')
              )
            )
            .limit(1);
          guardFirstSalary = !existing;
        }
      }
    }
    // A worker lives in one place at a time: accommodation periods may not
    // overlap. Close the previous stay before recording the next one.
    const accommodation = p.kind === 'accommodation';
    if (accommodation && !p.startOn)
      throw new HrError('Accommodation records need a move-in date.');
    const overlap = (recordId: string) =>
      sql`exists (select 1 from ${hrRecord} r where r.company_id = ${ctx.companyId} and r.person_id = ${p.personId} and r.kind = 'accommodation' and r.id <> ${recordId} and coalesce(r.start_on, '0000-01-01') <= ${p.endOn ?? '9999-12-31'} and coalesce(r.end_on, '9999-12-31') >= ${p.startOn ?? ''})`;
    if (accommodation) {
      const [clash] = await db()
        .select({ ok: sql<number>`1` })
        .from(hrPerson)
        .where(and(eq(hrPerson.id, p.personId), overlap(old?.id ?? '')));
      if (clash)
        throw new HrError(
          'This accommodation period overlaps another stay. End the previous accommodation first.',
          409
        );
    }
    if (p.kind === 'medical') assertPermission(ctx, 'medical.read');
    if (p.kind === 'salary_change') assertPermission(ctx, 'payroll.write');
    // A renewal names the record it replaces, so the expired one stops
    // reminding. Only one renewal may replace a given record.
    const renews = supersededRecordId(p);
    if (renews && renews !== (old ? supersededRecordId(old) : null)) {
      const previous = await scoped(ctx, hrRecord, renews);
      if (
        previous.id === old?.id ||
        previous.personId !== p.personId ||
        previous.kind !== p.kind ||
        ![...RENEWABLE_RECORD_KINDS, 'passport'].includes(p.kind)
      )
        throw new HrError(
          'Renewal must replace a record of the same person and kind'
        );
    }
    return persist(
      hrRecord,
      p,
      old,
      {
        personId: p.personId,
        category:
          p.kind === 'salary_change'
            ? 'finance'
            : p.kind === 'salary_terms'
              ? 'application'
              : 'record',
        eventType: `${p.kind}_${old ? 'updated' : 'recorded'}`,
        title: p.title,
        occurredOn: p.startOn ?? eventDate,
        sourceType: 'record',
        sensitivity:
          p.kind === 'medical'
            ? 'medical'
            : p.kind === 'salary_change'
              ? 'finance'
              : p.kind === 'salary_terms'
                ? 'application'
                : 'person',
        details: {
          kind: p.kind,
          endOn: p.endOn,
          renews,
          previous: old
            ? {
                startOn: old.startOn,
                endOn: old.endOn,
                reference: old.reference,
                amountCents: old.amountCents,
              }
            : null,
        },
      },
      (q, recordId) => [
        renews
          ? guard({
              table: hrRecord,
              column: 'reference',
              where: and(
                eq(hrRecord.id, recordId),
                eq(hrRecord.companyId, ctx.companyId)
              ),
              // Check after the write inside the same atomic batch. UNION
              // terminates even if pre-existing legacy data has a cycle.
              require: sql`not exists (
                with recursive ancestors(id) as (
                  select ${renews}
                  union
                  select json_extract(r.details_json, '$.supersedesRecordId')
                  from hr_record r join ancestors a on r.id = a.id
                  where r.company_id = ${ctx.companyId}
                    and json_valid(r.details_json)
                    and json_extract(r.details_json, '$.supersedesRecordId') is not null
                ) select 1 from ancestors where id = ${recordId}
              )`,
              message: 'Renewal records cannot form a cycle.',
            })
          : null,
        renews
          ? guard({
              table: hrRecord,
              column: 'title',
              where: and(
                eq(hrRecord.id, renews),
                eq(hrRecord.companyId, ctx.companyId)
              ),
              require: sql`(select count(*) from hr_record as renewal where renewal.company_id = ${ctx.companyId} and json_extract(renewal.details_json, '$.supersedesRecordId') = ${renews}) = 1`,
              message:
                'This record has already been renewed. Refresh and renew the latest record.',
            })
          : null,
        ...(accommodation
          ? [
              guard({
                table: hrPerson,
                column: 'id',
                where: and(
                  eq(hrPerson.id, p.personId),
                  eq(hrPerson.companyId, ctx.companyId)
                ),
                require: sql`not ${overlap(recordId)}`,
                message:
                  'This accommodation period overlaps another stay. End the previous accommodation first.',
              }),
            ]
          : []),
        ...(guardFirstSalary
          ? [
              guard({
                table: hrApplication,
                column: 'id',
                where: and(
                  eq(hrApplication.id, p.applicationId!),
                  eq(hrApplication.companyId, ctx.companyId)
                ),
                require: sql`not exists (select 1 from ${hrRecord} r where r.company_id=${ctx.companyId} and r.application_id=${p.applicationId} and r.kind='salary_terms' and r.id<>${recordId})`,
                message: 'Record changed. Reload before saving.',
              }),
            ]
          : []),
      ]
    );
  }
  throw new HrError('Unknown HR command');
}

const previousDay = (date: string) =>
  new Date(Date.parse(date + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(0, 10);

/**
 * Moves one open assignment to a new site foreman from `effectiveOn`.
 * An assignment that starts on or after that date is re-pointed; an earlier
 * one is closed the day before and continued by a new assignment, so the
 * dates already supervised keep their original foreman.
 */
function foremanHandoverSteps(
  ctx: HrContext,
  q: any,
  a: typeof hrAssignment.$inferSelect,
  foremanUserId: string | null,
  effectiveOn: string,
  meta: { action: string; reason: string; siteName: string }
): AtomicStep[] {
  const t = now();
  const where = and(
    eq(hrAssignment.id, a.id),
    eq(hrAssignment.companyId, ctx.companyId)
  );
  const audit = (entityId: string, before: unknown, after: unknown) =>
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: a.personId,
        entityType: 'assignment',
        entityId,
        action: meta.action,
        before,
        after,
        reason: meta.reason,
        sensitivity: 'time',
      })
    );
  const timeline = (sourceId: string) =>
    q.insert(hrTimeline).values(
      auditEvent(ctx, {
        personId: a.personId,
        category: 'employment',
        eventType: 'assignment_foreman_changed',
        title: `Site assignment: ${meta.siteName}`,
        occurredOn: effectiveOn,
        sourceType: 'assignment',
        sourceId,
        sensitivity: 'time',
        details: {
          siteId: a.siteId,
          previousForemanUserId: a.foremanUserId,
          foremanUserId,
          effectiveOn,
        },
      })
    );
  if (a.startOn >= effectiveOn) {
    const after = { ...a, foremanUserId, version: a.version + 1, updatedAt: t };
    return [
      versionGuard(ctx, hrAssignment, a),
      q
        .update(hrAssignment)
        .set({ foremanUserId, version: after.version, updatedAt: t })
        .where(where),
      audit(a.id, a, after),
      timeline(a.id),
    ];
  }
  const closed = {
    ...a,
    endOn: previousDay(effectiveOn),
    version: a.version + 1,
    updatedAt: t,
  };
  const next = {
    id: getUuid(),
    companyId: ctx.companyId,
    personId: a.personId,
    siteId: a.siteId,
    foremanUserId,
    startOn: effectiveOn,
    endOn: a.endOn,
    notes: a.notes,
    version: 1,
    createdAt: t,
    updatedAt: t,
  };
  return [
    versionGuard(ctx, hrAssignment, a),
    q
      .update(hrAssignment)
      .set({ endOn: closed.endOn, version: closed.version, updatedAt: t })
      .where(where),
    q.insert(hrAssignment).values(next),
    audit(a.id, a, closed),
    audit(next.id, null, next),
    timeline(next.id),
  ];
}
