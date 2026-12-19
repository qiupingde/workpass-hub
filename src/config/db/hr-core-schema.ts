import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const common = () => ({
  id: text('id').primaryKey(),
  companyId: text('company_id').notNull(),
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
export const hrCompany = sqliteTable('hr_company', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  uen: text('uen').notNull().default(''),
  cpfNumber: text('cpf_number').notNull().default(''),
  timezone: text('timezone').notNull().default('Asia/Singapore'),
  currency: text('currency').notNull().default('SGD'),
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
export const hrMembership = sqliteTable(
  'hr_membership',
  {
    ...common(),
    userId: text('user_id').notNull(),
    personId: text('person_id'),
    role: text('role').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    selfPayslipEnabled: integer('self_payslip_enabled', { mode: 'boolean' })
      .notNull()
      .default(true),
  },
  (t) => [
    uniqueIndex('hr_member_company_user').on(t.companyId, t.userId),
    uniqueIndex('hr_member_company_person').on(t.companyId, t.personId),
    check(
      'hr_membership_self_payslip_enabled',
      sql`${t.selfPayslipEnabled} in (0, 1)`
    ),
  ]
);
/** Person-scoped policy survives a company membership being replaced. */
export const hrPersonSelfAccess = sqliteTable(
  'hr_person_self_access',
  {
    companyId: text('company_id').notNull(),
    personId: text('person_id').notNull(),
    payslipEnabled: integer('payslip_enabled', { mode: 'boolean' }).notNull(),
    version: integer('version').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.personId] }),
    check(
      'hr_person_self_access_state',
      sql`${t.payslipEnabled} in (0, 1) and ${t.version} > 0`
    ),
  ]
);
/** Only explicitly published companies are discoverable before sign-in. */
export const hrCompanyLogin = sqliteTable('hr_company_login', {
  companyId: text('company_id').primaryKey(),
  publicCode: text('public_code').notNull().unique(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  version: integer('version').notNull().default(1),
  updatedAt: integer('updated_at').notNull(),
});
export const hrEmployeeLogin = sqliteTable(
  'hr_employee_login',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    personId: text('person_id').notNull(),
    userId: text('user_id').notNull(),
    employeeNumber: text('employee_number').notNull(),
    managedAccount: integer('managed_account', { mode: 'boolean' })
      .notNull()
      .default(false),
    requiresPasswordChange: integer('requires_password_change', {
      mode: 'boolean',
    })
      .notNull()
      .default(false),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_employee_login_number').on(t.companyId, t.employeeNumber),
    uniqueIndex('hr_employee_login_person').on(t.companyId, t.personId),
    uniqueIndex('hr_employee_login_user').on(t.companyId, t.userId),
    index('hr_employee_login_user_lookup').on(t.userId),
  ]
);
/**
 * Email/password staff accounts created by an administrator (there is no
 * public sign-up): the platform super admin provisions each company's first
 * admin, and company admins provision HR, caseworker, finance and foreman
 * accounts. They start with an administrator-issued initial password that
 * must be replaced before any HR request is served.
 */
export const hrStaffAccount = sqliteTable('hr_staff_account', {
  userId: text('user_id').primaryKey(),
  requiresPasswordChange: integer('requires_password_change', {
    mode: 'boolean',
  })
    .notNull()
    .default(true),
  createdBy: text('created_by').notNull(),
  createdAt: integer('created_at').notNull(),
});
/** Shared DB buckets, so worker/process restarts cannot reset login limits. */
export const hrLoginThrottle = sqliteTable('hr_login_throttle', {
  id: text('id').primaryKey(),
  count: integer('count').notNull(),
  expiresAt: integer('expires_at').notNull(),
});
export const hrPerson = sqliteTable(
  'hr_person',
  {
    ...common(),
    personnelCode: text('personnel_code').notNull().default(''),
    fullName: text('full_name').notNull(),
    chineseName: text('chinese_name').notNull().default(''),
    payslipLocale: text('payslip_locale').notNull().default('auto'),
    profileEmail: text('profile_email').notNull().default(''),
    homeCountryAddress: text('home_country_address').notNull().default(''),
    singaporeAddress: text('singapore_address').notNull().default(''),
    emergencyContactName: text('emergency_contact_name').notNull().default(''),
    emergencyContactRelationship: text('emergency_contact_relationship')
      .notNull()
      .default(''),
    emergencyContactPhone: text('emergency_contact_phone')
      .notNull()
      .default(''),
    fatherName: text('father_name').notNull().default(''),
    motherName: text('mother_name').notNull().default(''),
    previousEmployer: text('previous_employer').notNull().default(''),
    shoeSize: text('shoe_size').notNull().default(''),
    nationality: text('nationality').notNull().default(''),
    homeRegion: text('home_region').notNull().default(''),
    gender: text('gender').notNull().default(''),
    dob: text('dob'),
    passportNumber: text('passport_number'),
    passportExpiry: text('passport_expiry'),
    fin: text('fin'),
    wpNumber: text('wp_number').notNull().default(''),
    phone: text('phone').notNull().default(''),
    status: text('status').notNull().default('prospect'),
    origin: text('origin').notNull().default('manual'),
    occupation: text('occupation').notNull().default(''),
    detailsJson: text('details_json').notNull().default('{}'),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    index('hr_person_company').on(t.companyId),
    uniqueIndex('hr_person_passport').on(t.companyId, t.passportNumber),
    uniqueIndex('hr_person_fin').on(t.companyId, t.fin),
    check(
      'hr_person_payslip_locale',
      sql`${t.payslipLocale} in ('auto','en','zh','bn','ms','th','hi','my','ta')`
    ),
  ]
);
export const hrApplication = sqliteTable(
  'hr_application',
  {
    ...common(),
    personId: text('person_id').notNull(),
    type: text('type').notNull().default('new'),
    origin: text('origin').notNull().default('manual'),
    status: text('status').notNull().default('draft'),
    employerName: text('employer_name').notNull(),
    employerUen: text('employer_uen').notNull().default(''),
    mainContractor: text('main_contractor').notNull().default(''),
    arrivalOn: text('arrival_on'),
    reference: text('reference').notNull().default(''),
    assigneeUserId: text('assignee_user_id'),
    submittedOn: text('submitted_on'),
    issuedOn: text('issued_on'),
    ipaExpiry: text('ipa_expiry'),
    permitExpiry: text('permit_expiry'),
    cardReceivedOn: text('card_received_on'),
    officialStatus: text('official_status').notNull().default(''),
    officialCheckedAt: text('official_checked_at'),
    notes: text('notes').notNull().default(''),
    snapshotJson: text('snapshot_json'),
    createdBy: text('created_by').notNull(),
  },
  (t) => [index('hr_application_person').on(t.companyId, t.personId)]
);
export const hrApplicationSnapshot = sqliteTable(
  'hr_application_snapshot',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    applicationId: text('application_id').notNull(),
    personId: text('person_id').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_snapshot_application').on(t.companyId, t.applicationId),
  ]
);
export const hrTask = sqliteTable('hr_task', {
  ...common(),
  personId: text('person_id').notNull(),
  applicationId: text('application_id'),
  onboardingDraftId: text('onboarding_draft_id'),
  onboardingProfileField: text('onboarding_profile_field'),
  title: text('title').notNull(),
  status: text('status').notNull().default('todo'),
  dueOn: text('due_on'),
  assigneeUserId: text('assignee_user_id'),
  notes: text('notes').notNull().default(''),
  completedOn: text('completed_on'),
});
export const hrSite = sqliteTable('hr_site', {
  ...common(),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  /** WGS84 point picked on the map; both null or both set, inside Singapore. */
  latitude: real('latitude'),
  longitude: real('longitude'),
  foremanUserId: text('foreman_user_id'),
  status: text('status').notNull().default('active'),
});
export const hrAssignment = sqliteTable(
  'hr_assignment',
  {
    ...common(),
    personId: text('person_id').notNull(),
    siteId: text('site_id').notNull(),
    foremanUserId: text('foreman_user_id'),
    startOn: text('start_on').notNull(),
    endOn: text('end_on'),
    notes: text('notes').notNull().default(''),
  },
  (t) => [
    index('hr_assignment_scope').on(t.companyId, t.foremanUserId, t.personId),
  ]
);
export const hrEmployment = sqliteTable('hr_employment', {
  ...common(),
  personId: text('person_id').notNull(),
  applicationId: text('application_id'),
  employerName: text('employer_name').notNull(),
  jobTitle: text('job_title').notNull().default(''),
  startOn: text('start_on').notNull(),
  confirmationOn: text('confirmation_on'),
  endOn: text('end_on'),
  status: text('status').notNull().default('active'),
  notes: text('notes').notNull().default(''),
});
export const hrRecord = sqliteTable(
  'hr_record',
  {
    ...common(),
    personId: text('person_id').notNull(),
    applicationId: text('application_id'),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    reference: text('reference').notNull().default(''),
    issuer: text('issuer').notNull().default(''),
    startOn: text('start_on'),
    endOn: text('end_on'),
    amountCents: integer('amount_cents'),
    detailsJson: text('details_json').notNull().default('{}'),
  },
  (t) => [index('hr_record_person').on(t.companyId, t.personId)]
);
export const hrDocument = sqliteTable(
  'hr_document',
  {
    ...common(),
    personId: text('person_id').notNull(),
    applicationId: text('application_id'),
    kind: text('kind').notNull(),
    supersedesId: text('supersedes_id'),
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    expiresOn: text('expires_on'),
    createdBy: text('created_by').notNull(),
  },
  (t) => [index('hr_document_person').on(t.companyId, t.personId)]
);
export const hrTimeline = sqliteTable(
  'hr_timeline',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    personId: text('person_id').notNull(),
    category: text('category').notNull(),
    eventType: text('event_type').notNull(),
    title: text('title').notNull(),
    occurredOn: text('occurred_on').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    sensitivity: text('sensitivity').notNull().default('person'),
    actorUserId: text('actor_user_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('hr_timeline_person_date').on(t.companyId, t.personId, t.occurredOn),
  ]
);

/** Append-only through application services; no edit/delete command is exposed. */
export const hrAuditLog = sqliteTable(
  'hr_audit_log',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    personId: text('person_id'),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    recordedAt: integer('recorded_at').notNull(),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    reason: text('reason').notNull().default(''),
    sensitivity: text('sensitivity').notNull(),
  },
  (t) => [
    index('hr_audit_company_time').on(t.companyId, t.recordedAt),
    index('hr_audit_person').on(t.companyId, t.personId),
    index('hr_audit_entity').on(t.companyId, t.entityType, t.entityId),
  ]
);

export const hrTag = sqliteTable(
  'hr_tag',
  {
    ...common(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    color: text('color').notNull().default('#0F766E'),
    description: text('description').notNull().default(''),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('hr_tag_company_name').on(t.companyId, t.nameKey)]
);

/** Retain retired assignments for history; a person may have many independent categories. */
export const hrPersonTag = sqliteTable(
  'hr_person_tag',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    personId: text('person_id').notNull(),
    tagId: text('tag_id').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_person_tag_unique').on(t.companyId, t.personId, t.tagId),
    index('hr_person_tag_lookup').on(t.companyId, t.tagId, t.active),
  ]
);
