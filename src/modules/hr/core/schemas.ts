import { and, desc, eq, sql } from 'drizzle-orm';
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
import { insideSingapore, roundCoordinate } from '@/config/hr/geo';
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

import { salaryTermsDetailsSchema } from '../salary-terms';

export const text = (max = 300) => z.string().trim().max(max);

export const required = (max = 300) => text(max).min(1);

export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v,
    'Invalid date'
  );

export const optionalDay = z.preprocess(
  (v) => (v === '' || v === undefined ? null : v),
  day.nullable()
);

export const optionalId = z.preprocess(
  (v) => (v === '' || v === undefined ? null : v),
  required().nullable()
);

export const json = z.preprocess(
  (v) =>
    typeof v === 'object' && v !== null ? JSON.stringify(v) : (v ?? '{}'),
  z
    .string()
    .max(24000)
    .refine((v) => {
      try {
        return (
          !!JSON.parse(v) &&
          !Array.isArray(JSON.parse(v)) &&
          typeof JSON.parse(v) === 'object'
        );
      } catch {
        return false;
      }
    }, 'Expected JSON object')
);

export const range = (v: { startOn?: string | null; endOn?: string | null }) =>
  !v.startOn || !v.endOn || v.endOn >= v.startOn;

export const cleanIdentifier = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().toUpperCase() || null : (v ?? null)),
  z.string().max(40).nullable()
);

export const personSchema = z.object({
  personnelCode: text(80).default(''),
  fullName: required(180),
  chineseName: text(180).default(''),
  payslipLocale: z
    .enum(['auto', 'en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'])
    .default('auto'),
  profileEmail: text(254)
    .refine(
      (value) => !value || z.email().safeParse(value).success,
      'Invalid profile email'
    )
    .default(''),
  homeCountryAddress: text(500).default(''),
  singaporeAddress: text(500).default(''),
  emergencyContactName: text(180).default(''),
  emergencyContactRelationship: text(80).default(''),
  emergencyContactPhone: text(60).default(''),
  fatherName: text(180).default(''),
  motherName: text(180).default(''),
  previousEmployer: text(200).default(''),
  shoeSize: text(40).default(''),
  nationality: text(80).default(''),
  homeRegion: text(80).default(''),
  gender: text(30).default(''),
  dob: optionalDay,
  passportNumber: cleanIdentifier,
  passportExpiry: optionalDay,
  fin: cleanIdentifier,
  wpNumber: text(50).default(''),
  phone: text(60).default(''),
  status: z.enum(['prospect', 'active', 'inactive']).default('prospect'),
  origin: z.enum(['passport', 'ipa', 'manual']).default('manual'),
  occupation: text(200).default(''),
  detailsJson: json,
});

export const applicationSchema = z.object({
  personId: required(),
  type: z
    .enum(['new', 'renewal', 'appeal', 'change', 'cancellation'])
    .default('new'),
  origin: z.enum(['passport', 'ipa', 'manual']).default('manual'),
  employerName: required(),
  employerUen: text(80).default(''),
  mainContractor: text(200).default(''),
  arrivalOn: optionalDay,
  reference: text(100).default(''),
  assigneeUserId: optionalId,
  submittedOn: optionalDay,
  issuedOn: optionalDay,
  ipaExpiry: optionalDay,
  permitExpiry: optionalDay,
  cardReceivedOn: optionalDay,
  officialStatus: text(200).default(''),
  officialCheckedAt: optionalDay,
  notes: text(4000).default(''),
});

export const taskSchema = z.object({
  personId: required(),
  applicationId: optionalId,
  title: required(),
  status: z.enum(['todo', 'doing', 'done', 'not_applicable']).default('todo'),
  dueOn: optionalDay,
  assigneeUserId: optionalId,
  notes: text(4000).default(''),
});

/** '' / null clears; form strings must be plain decimals, never 1e3 or hex. */
const optionalCoordinate = z.preprocess(
  (v) =>
    v === '' || v === undefined || v === null
      ? null
      : typeof v === 'string' && /^\s*-?\d{1,3}(\.\d{1,12})?\s*$/.test(v)
        ? Number(v)
        : v,
  z.number().finite().nullable()
);

/** Field shape only (agent tool catalogue); saves go through siteSchema. */
export const siteFields = z.object({
  name: required(),
  address: text(500).default(''),
  latitude: optionalCoordinate.default(null),
  longitude: optionalCoordinate.default(null),
  foremanUserId: optionalId,
  status: z.enum(['active', 'inactive']).default('active'),
});

export const siteSchema = siteFields
  .refine(
    (v) => (v.latitude === null) === (v.longitude === null),
    'Enter both latitude and longitude, or clear both.'
  )
  .refine(
    (v) => v.latitude === null || insideSingapore(v.latitude, v.longitude),
    'Site location must be inside Singapore.'
  )
  .transform((v) => ({
    ...v,
    latitude: v.latitude === null ? null : roundCoordinate(v.latitude),
    longitude: v.longitude === null ? null : roundCoordinate(v.longitude),
  }));

export const assignmentSchema = z
  .object({
    personId: required(),
    siteId: required(),
    foremanUserId: optionalId,
    startOn: day,
    endOn: optionalDay,
    notes: text(2000).default(''),
  })
  .refine(range, 'End date precedes start date');

export const employmentSchema = z
  .object({
    personId: required(),
    applicationId: optionalId,
    employerName: required(),
    jobTitle: text(200).default(''),
    startOn: day,
    confirmationOn: optionalDay,
    endOn: optionalDay,
    status: z.enum(['active', 'ended', 'planned']).default('active'),
    notes: text(4000).default(''),
  })
  .refine(range, 'End date precedes start date')
  .refine(
    (v) => !v.confirmationOn || v.confirmationOn >= v.startOn,
    'Confirmation date precedes employment start date'
  )
  // Leave, payroll and history all date the end from endOn; an ended row
  // without one would be stamped with the day it was typed in.
  .refine(
    (v) => v.status !== 'ended' || !!v.endOn,
    'An ended employment requires its end date'
  );

/** One salary-terms validator for every entry path (onboarding, IPA import,
 * record.save); unknown keys such as provenance are preserved. */
export { salaryTermsDetailsSchema } from '../salary-terms';

export const recordSchema = z
  .object({
    personId: required(),
    applicationId: optionalId,
    kind: z.enum(RECORD_KINDS),
    title: required(),
    reference: text(150).default(''),
    issuer: text(200).default(''),
    startOn: optionalDay,
    endOn: optionalDay,
    amountCents: z.preprocess(
      (v) => (v === '' || v === undefined ? null : v),
      z.number().int().nonnegative().max(1e12).nullable()
    ),
    detailsJson: json,
  })
  .refine(range, 'End date precedes start date')
  .superRefine((v, c) => {
    if (v.kind !== 'salary_terms') return;
    let details: unknown;
    try {
      details = JSON.parse(v.detailsJson);
    } catch {
      return; // already reported by the json field
    }
    const parsed = salaryTermsDetailsSchema.safeParse(details);
    if (!parsed.success)
      c.addIssue({
        code: 'custom',
        path: ['detailsJson', ...parsed.error.issues[0].path.map(String)],
        message: `Invalid salary terms: ${parsed.error.issues[0].path.join('.')} ${parsed.error.issues[0].message}`,
      });
  });
