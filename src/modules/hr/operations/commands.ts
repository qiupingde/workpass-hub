import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';
import { advanceCommands } from './advance-commands';
import { paymentCommands } from './payment-commands';
import { payrollCommands } from './payroll-commands';
import {
  cents,
  changed,
  claim,
  Data,
  day,
  event,
  identity,
  idSchema,
  meta,
  note,
  paymentInput,
  payrollLines,
  positiveCents,
  requestKey,
  requiredNote,
  row,
  today,
  version,
} from './shared';
import { timeCommands } from './time-commands';
import { assignmentGuard } from './time-scope';
import { write } from './write';

const handlers = {
  'time.save': timeCommands,
  'time.void': timeCommands,
  'time.submit': timeCommands,
  'time.approve': timeCommands,
  'time.reject': timeCommands,
  'advance.create': advanceCommands,
  'advance.save': advanceCommands,
  'advance.void': advanceCommands,
  'advance.approve': advanceCommands,
  'advance.disburse': advanceCommands,
  'advance.refund': advanceCommands,
  'payroll.create': payrollCommands,
  'payroll.save': payrollCommands,
  'payroll.allocate': payrollCommands,
  'payroll.unallocate': payrollCommands,
  'payroll.approve': payrollCommands,
  'payroll.void': payrollCommands,
  'payment.create': paymentCommands,
  'payment.reverse': paymentCommands,
};
export async function operationsCommand(
  ctx: HrContext,
  action: string,
  raw: Data
) {
  const handler = handlers[action as keyof typeof handlers];
  if (handler) return handler(ctx, action, raw);
  throw new Error('Unsupported HR operations command');
}
