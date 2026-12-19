import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';

/** Metadata only: payroll drafts and their receipts remain separate atomic records. */
export const hrPayrollBatch = sqliteTable(
  'hr_payroll_batch',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    createdBy: text('created_by').notNull(),
    createKey: text('create_key').notNull(),
    inputHash: text('input_hash').notNull(),
    windowJson: text('window_json').notNull(),
    itemCount: integer('item_count').notNull(),
    status: text('status').notNull().default('active'),
    cancelKey: text('cancel_key'),
    cancelHash: text('cancel_hash'),
    cancelReason: text('cancel_reason'),
    cancelledAt: integer('cancelled_at'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_batch_create_key').on(t.companyId, t.createKey),
    uniqueIndex('hr_payroll_batch_cancel_key').on(t.companyId, t.cancelKey),
    index('hr_payroll_batch_owner').on(t.companyId, t.createdBy, t.createdAt),
    check(
      'hr_payroll_batch_state',
      sql`${t.status} in ('active','cancelled') and ${t.version}>0 and ${t.itemCount} between 1 and 10 and length(${t.inputHash})=64 and json_valid(${t.windowJson}) and ((${t.status}='active' and ${t.cancelKey} is null and ${t.cancelHash} is null and ${t.cancelReason} is null and ${t.cancelledAt} is null) or (${t.status}='cancelled' and ${t.cancelKey} is not null and ${t.cancelHash} is not null and length(${t.cancelHash})=64 and ${t.cancelReason} is not null and length(${t.cancelReason})>0 and ${t.cancelledAt} is not null))`
    ),
  ]
);

/** Immutable per-person preview references and independent payroll request keys. */
export const hrPayrollBatchItem = sqliteTable(
  'hr_payroll_batch_item',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    batchId: text('batch_id')
      .notNull()
      .references(() => hrPayrollBatch.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    ordinal: integer('ordinal').notNull(),
    sourceFingerprint: text('source_fingerprint').notNull(),
    intentFingerprint: text('intent_fingerprint').notNull(),
    pendingTimeJson: text('pending_time_json').notNull(),
    pendingAcknowledged: integer('pending_acknowledged', {
      mode: 'boolean',
    }).notNull(),
    saveKey: text('save_key').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_batch_item_person').on(
      t.companyId,
      t.batchId,
      t.personId
    ),
    uniqueIndex('hr_payroll_batch_item_order').on(t.batchId, t.ordinal),
    uniqueIndex('hr_payroll_batch_item_save_key').on(t.companyId, t.saveKey),
    check(
      'hr_payroll_batch_item_state',
      sql`${t.ordinal} between 0 and 9 and length(${t.sourceFingerprint})=64 and length(${t.intentFingerprint})=64 and length(${t.saveKey}) between 8 and 120 and json_valid(${t.pendingTimeJson}) and ${t.pendingAcknowledged} in (0,1)`
    ),
  ]
);
