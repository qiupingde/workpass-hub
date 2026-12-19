import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const owned = () => ({
  id: text('id').primaryKey(),
  companyId: text('company_id').notNull(),
  userId: text('user_id').notNull(),
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Storage foundation only; no client or notification path uses it yet. */
export const hrExpirySnooze = sqliteTable(
  'hr_expiry_snooze',
  {
    ...owned(),
    personId: text('person_id').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    deadlineKind: text('deadline_kind').notNull(),
    dueOn: text('due_on').notNull(),
    untilAt: integer('until_at').notNull(),
    clearedAt: integer('cleared_at'),
    reason: text('reason').notNull(),
  },
  (t) => [
    uniqueIndex('hr_expiry_snooze_identity').on(
      t.companyId,
      t.userId,
      t.personId,
      t.sourceType,
      t.sourceId,
      t.deadlineKind,
      t.dueOn
    ),
    index('hr_expiry_snooze_owner').on(t.companyId, t.userId, t.untilAt),
    check(
      'hr_expiry_snooze_valid',
      sql`${t.sourceType} in ('person','application','record','document') and ${t.version}>0 and ${t.untilAt}>0 and length(trim(${t.reason})) between 1 and 1000`
    ),
  ]
);
export const hrNotification = sqliteTable(
  'hr_notification',
  {
    ...owned(),
    eventKey: text('event_key').notNull(),
    permissionKey: text('permission_key').notNull(),
    kind: text('kind').notNull(),
    severity: text('severity').notNull(),
    personId: text('person_id'),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    dataJson: text('data_json').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    readAt: integer('read_at'),
    acknowledgedAt: integer('acknowledged_at'),
  },
  (t) => [
    uniqueIndex('hr_notification_event').on(t.companyId, t.userId, t.eventKey),
    index('hr_notification_owner').on(t.companyId, t.userId, t.active),
  ]
);
export const hrNotificationPreference = sqliteTable(
  'hr_notification_preference',
  {
    ...owned(),
    dataJson: text('data_json').notNull(),
  },
  (t) => [
    uniqueIndex('hr_notification_preference_owner').on(t.companyId, t.userId),
  ]
);
export const hrNotificationEndpoint = sqliteTable(
  'hr_notification_endpoint',
  {
    ...owned(),
    channel: text('channel').notNull(),
    address: text('address').notNull().default(''),
    addressHash: text('address_hash').notNull().default(''),
    masked: text('masked').notNull().default(''),
    status: text('status').notNull().default('draft'),
    verifiedAt: integer('verified_at'),
    consentAt: integer('consent_at'),
  },
  (t) => [
    uniqueIndex('hr_notification_endpoint_owner').on(
      t.companyId,
      t.userId,
      t.channel
    ),
  ]
);
export const hrNotificationBinding = sqliteTable(
  'hr_notification_binding',
  {
    ...owned(),
    endpointId: text('endpoint_id').notNull(),
    channel: text('channel').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    permissionKey: text('permission_key').notNull(),
    expiresAt: integer('expires_at').notNull(),
    status: text('status').notNull().default('pending'),
    pendingAddress: text('pending_address'),
    masked: text('masked'),
  },
  (t) => [
    index('hr_notification_binding_owner').on(t.companyId, t.userId, t.channel),
  ]
);
export const hrNotificationRule = sqliteTable(
  'hr_notification_rule',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    kind: text('kind').notNull(),
    dataJson: text('data_json').notNull(),
    version: integer('version').notNull().default(1),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('hr_notification_rule_kind').on(t.companyId, t.kind)]
);
export const hrNotificationDelivery = sqliteTable(
  'hr_notification_delivery',
  {
    ...owned(),
    eventKey: text('event_key').notNull().unique(),
    endpointId: text('endpoint_id').notNull(),
    permissionKey: text('permission_key').notNull(),
    channel: text('channel').notNull(),
    kind: text('kind').notNull(),
    dataJson: text('data_json').notNull(),
    status: text('status').notNull().default('queued'),
    reason: text('reason').notNull().default(''),
    providerId: text('provider_id'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: integer('next_attempt_at').notNull(),
    leaseUntil: integer('lease_until'),
  },
  (t) => [
    index('hr_notification_delivery_owner').on(
      t.companyId,
      t.userId,
      t.createdAt
    ),
  ]
);
