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

import { administrationCommands } from './administration-commands';
import { applicationsCommands } from './applications-commands';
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
import {
  expectedVersion,
  relationships,
  save,
  unchanged,
  versionGuard,
} from './persistence';
import { personnelCommands } from './personnel-commands';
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

const handlers = {
  'company.save': administrationCommands,
  'tag.save': administrationCommands,
  'person.tags.save': personnelCommands,
  'person.save': personnelCommands,
  'application.save': applicationsCommands,
  'application.transition': applicationsCommands,
  'application.extendIpa': applicationsCommands,
  'task.save': personnelCommands,
  'site.save': personnelCommands,
  'assignment.save': personnelCommands,
  'employment.save': personnelCommands,
  'record.save': personnelCommands,
  'member.save': administrationCommands,
  'member.createAccount': administrationCommands,
};
export async function coreCommand(
  ctx: HrContext,
  action: string,
  input: unknown
) {
  const handler = handlers[action as keyof typeof handlers];
  if (handler) return handler(ctx, action, input);
  throw new HrError('Unknown HR command');
}
