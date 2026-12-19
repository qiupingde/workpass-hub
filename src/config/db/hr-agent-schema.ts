import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { hrCompany } from './hr-core-schema';

export const hrAgentSettings = sqliteTable('hr_agent_settings', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => hrCompany.id),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  source: text('source').notNull().default('company'),
  protocol: text('protocol').notNull().default('chat'),
  baseUrl: text('base_url').notNull().default('https://api.deepseek.com'),
  model: text('model').notNull().default('deepseek-flash'),
  encryptedKey: text('encrypted_key').notNull().default(''),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const hrAgentConversation = sqliteTable(
  'hr_agent_conversation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    userId: text('user_id').notNull(),
    permissionKey: text('permission_key').notNull(),
    title: text('title').notNull(),
    messagesJson: text('messages_json').notNull().default('[]'),
    status: text('status').notNull().default('idle'),
    lastRequestKey: text('last_request_key'),
    lastRequestHash: text('last_request_hash'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_agent_conversation_owner').on(
      t.companyId,
      t.userId,
      t.permissionKey
    ),
  ]
);

/** A proposal contains a server-owned command. The model cannot confirm it. */
export const hrAgentProposal = sqliteTable(
  'hr_agent_proposal',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => hrAgentConversation.id),
    userId: text('user_id').notNull(),
    permissionKey: text('permission_key').notNull(),
    action: text('action').notNull(),
    dataJson: text('data_json').notNull(),
    previewJson: text('preview_json').notNull(),
    status: text('status').notNull().default('pending'),
    resultJson: text('result_json'),
    error: text('error'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    executedAt: integer('executed_at'),
  },
  (t) => [
    index('hr_agent_proposal_conversation').on(
      t.companyId,
      t.userId,
      t.conversationId
    ),
  ]
);

/** Private chat sources; business dossier linkage only happens on confirmation. */
export const hrAgentAttachment = sqliteTable(
  'hr_agent_attachment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => hrAgentConversation.id),
    userId: text('user_id').notNull(),
    permissionKey: text('permission_key').notNull(),
    filename: text('filename').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    size: integer('size').notNull(),
    kind: text('kind').notNull(),
    text: text('text').notNull(),
    fieldsJson: text('fields_json').notNull().default('{}'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [
    index('hr_agent_attachment_owner').on(
      t.companyId,
      t.userId,
      t.conversationId
    ),
  ]
);
