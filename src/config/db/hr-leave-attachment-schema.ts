import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrLeaveRequest } from './hr-leave-schema';

/** Private encrypted medical evidence. No file content, filename or diagnosis is logged. */
export const hrLeaveAttachment = sqliteTable(
  'hr_leave_attachment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    uploadedBy: text('uploaded_by').notNull(),
    clientUploadId: text('client_upload_id').notNull(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    medicalMetadataCipher: text('medical_metadata_cipher'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_attachment_upload').on(
      t.companyId,
      t.uploadedBy,
      t.clientUploadId
    ),
    index('hr_leave_attachment_request').on(
      t.companyId,
      t.requestId,
      t.createdAt
    ),
  ]
);
