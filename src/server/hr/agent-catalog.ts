import { z } from 'zod';

import type { AgentEntity } from '@/config/hr/agent-types';
import { NOTIFICATION_AGENT_ACTIONS } from '@/config/hr/notification-agent-actions';
import type { HrContext } from '@/config/hr/types';
import {
  applicationSchema,
  assignmentSchema,
  employmentSchema,
  personSchema,
  recordSchema,
  siteFields,
  taskSchema,
} from '@/modules/hr/core';
import { agentOnboardingDataSchema } from '@/modules/hr/onboarding';

const id = z.string().min(1).max(100);
const date = z.iso.date();
const note = z.string().trim().min(1).max(4000);
const amount = z.number().int().positive().max(100_000_000);
const method = z.enum(['bank', 'cash', 'paynow', 'other']);
const identity = z.object({ id, reason: note.optional() });
const lines = z
  .array(
    z.object({
      type: z.enum(['earning', 'deduction']),
      label: note,
      amountCents: z.number().int().nonnegative().max(100_000_000),
    })
  )
  .min(1)
  .max(100);

type Action = {
  permissions: string[];
  schema: z.ZodType;
  entity?: AgentEntity;
  description: string;
};
export const AGENT_ACTIONS: Record<string, Action> = {
  ...NOTIFICATION_AGENT_ACTIONS,
  'person.save': {
    permissions: ['person.write'],
    entity: 'people',
    schema: personSchema.partial().extend({ id, changeReason: note }),
    description:
      'Update an existing dossier. New workers must use onboarding.save so completeness is checked. Use only fields explicitly requested.',
  },
  'application.save': {
    permissions: ['application.write'],
    entity: 'applications',
    schema: applicationSchema.partial().extend({
      id: id.optional(),
      personId: id.optional(),
      employerName: note.optional(),
      changeReason: note.optional(),
    }),
    description:
      'Create an application or edit existing details. New applications need personId and employerName; officialStatus is manually checked, never a MOM submission.',
  },
  'application.transition': {
    permissions: ['application.write'],
    entity: 'applications',
    schema: identity.extend({
      status: z.enum([
        'submitted',
        'ipa_approved',
        'preparing',
        'issued',
        'card_received',
        'closed',
        'rejected',
        'withdrawn',
      ]),
      occurredOn: date,
      reason: note.optional(),
      ipaExpiry: date.optional(),
      permitExpiry: date.optional(),
    }),
    description:
      'Record an internal application transition. Rejected or withdrawn cases need a reason. Approving an IPA needs ipaExpiry and issuing a Work Permit needs permitExpiry unless already recorded; stage dates already entered are kept. Do not claim external MOM submission.',
  },
  'application.extendIpa': {
    permissions: ['application.write'],
    entity: 'applications',
    schema: identity.extend({ ipaExpiry: date, reference: note, reason: note }),
    description:
      'Record an IPA extension before permit issuance, with the official extension reference. This is distinct from Work Permit renewal.',
  },
  'task.save': {
    permissions: ['task.write'],
    entity: 'tasks',
    schema: taskSchema
      .partial()
      .extend({ id: id.optional(), changeReason: note.optional() }),
    description:
      'Create or update a follow-up task. New tasks need personId and title.',
  },
  'site.save': {
    permissions: ['site.write'],
    entity: 'sites',
    schema: siteFields
      .partial()
      .extend({ id: id.optional(), changeReason: note.optional() }),
    description:
      'Create or update a site. New sites need a name. latitude/longitude are optional, set together and must be inside Singapore.',
  },
  'assignment.save': {
    permissions: ['site.write'],
    entity: 'assignments',
    schema: assignmentSchema,
    description:
      'Create a dated site assignment with personId, siteId, startOn, optional endOn and responsible foremanUserId.',
  },
  'employment.save': {
    permissions: ['employment.write'],
    schema: employmentSchema,
    description:
      'Record an employment period linked to the dossier and optionally an application.',
  },
  'record.save': {
    permissions: ['record.write'],
    entity: 'records',
    schema: recordSchema,
    description:
      'Register a dossier record such as passport, education or insurance. Requires personId, kind and title. Medical and salary records remain permission restricted.',
  },
  'tag.save': {
    permissions: ['tag.write'],
    entity: 'tags',
    schema: z.object({
      id: id.optional(),
      name: note,
      color: z.string().max(50).optional(),
      description: z.string().max(2000).optional(),
      archived: z.boolean().optional(),
      changeReason: note.optional(),
    }),
    description:
      'Create, rename or archive a worker category. Categories do not grant permissions.',
  },
  'person.tags.save': {
    permissions: ['person.write', 'tag.write'],
    entity: 'people',
    schema: z.object({
      personId: id,
      tagIds: z.array(id).max(50),
      changeReason: note.optional(),
    }),
    description:
      'Replace a worker category selection using IDs from query_records; archived tags cannot be newly assigned.',
  },
  'member.save': {
    permissions: ['member.write'],
    entity: 'members',
    schema: z.object({
      id: id.optional(),
      email: z.email(),
      role: z.enum(['admin', 'hr', 'caseworker', 'finance', 'foreman']),
      active: z.boolean().default(true),
      changeReason: note.optional(),
    }),
    description:
      'Add an already registered company member or change a role. Only company administrators can do this; no messages are sent.',
  },
  'time.save': {
    permissions: ['time.write'],
    entity: 'timesheets',
    schema: z.object({
      id: id.optional(),
      personId: id,
      siteId: id,
      date,
      startTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
      endTime: z
        .string()
        .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)
        .optional(),
      breakMinutes: z.number().int().min(0).max(1440).default(0),
      normalMinutes: z.number().int().min(0).max(1440),
      otMinutes: z.number().int().min(0).max(1440).default(0),
      remark: z.string().max(4000).default(''),
      changeReason: note.optional(),
    }),
    description:
      'Save manual work time, using integer minutes. Time intervals and breaks must match normal + OT. Cross-midnight work needs separate dates; same-day multi-site slots are allowed, overlaps rejected. Only assigned sites/dates for foremen.',
  },
  'time.submit': {
    permissions: ['time.write'],
    entity: 'timesheets',
    schema: identity,
    description: 'Submit one draft or edited rejected timesheet for HR review.',
  },
  'time.approve': {
    permissions: ['time.approve'],
    entity: 'timesheets',
    schema: identity,
    description: 'Approve one submitted timesheet.',
  },
  'time.reject': {
    permissions: ['time.approve'],
    entity: 'timesheets',
    schema: z.object({ id, reason: note }),
    description: 'Reject one submitted timesheet with a reason.',
  },
  'time.void': {
    permissions: ['time.write'],
    entity: 'timesheets',
    schema: z.object({ id, reason: note }),
    description:
      'Void a timesheet, preserving history. Only HR/admin can void submitted or approved entries.',
  },
  'advance.create': {
    permissions: ['advance.write'],
    schema: z.object({
      personId: id,
      amountCents: amount,
      occurredOn: date,
      reason: note,
    }),
    description:
      'Create an advance draft. Currency is SGD; integer cents. This does not register an actual payment.',
  },
  'advance.save': {
    permissions: ['advance.write'],
    entity: 'advances',
    schema: identity.extend({
      amountCents: amount.optional(),
      occurredOn: date.optional(),
      reason: note,
    }),
    description: 'Edit an advance draft.',
  },
  'advance.void': {
    permissions: ['advance.write'],
    entity: 'advances',
    schema: z.object({ id, reason: note }),
    description: 'Void an unpaid advance draft.',
  },
  'advance.disburse': {
    permissions: ['advance.write', 'payment.write'],
    entity: 'advances',
    schema: z.object({
      id,
      occurredOn: date,
      method,
      reference: z.string().max(200).default(''),
    }),
    description:
      'Register the actual full advance payment. Ask for actual payment date/method/reference. Partial advance payments are not supported; do not assume a transfer occurred.',
  },
  'advance.refund': {
    permissions: ['advance.write', 'payment.write'],
    entity: 'advances',
    schema: z.object({
      id,
      amountCents: amount,
      occurredOn: date,
      method,
      reference: z.string().max(200).default(''),
      reason: note,
    }),
    description:
      'Register an actual advance refund, with a reason. Reserved or settled funds cannot be refunded.',
  },
  'payroll.create': {
    permissions: ['payroll.write'],
    schema: z.object({
      personId: id,
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      lines,
      notes: z.string().max(4000).default(''),
    }),
    description:
      'Create a manual monthly payroll draft with separate earnings/deductions in integer SGD cents. No statutory automatic calculation; approval and actual payments are separate.',
  },
  'payroll.save': {
    permissions: ['payroll.write'],
    entity: 'payrolls',
    schema: z.object({ id, lines, notes: z.string().max(4000).default('') }),
    description: 'Edit a draft payroll and its itemized earnings/deductions.',
  },
  'payroll.allocate': {
    permissions: ['payroll.write'],
    schema: z.object({ payrollId: id, advanceId: id, amountCents: amount }),
    description:
      'Reserve an advance repayment against a draft payroll. Same company/person only; balance must be available. One advance may span multiple payrolls.',
  },
  'payroll.unallocate': {
    permissions: ['payroll.write'],
    entity: 'allocations',
    schema: z.object({ id, reason: note }),
    description:
      'Release a reserved draft advance allocation with a reason, retaining history.',
  },
  'payroll.approve': {
    permissions: ['payroll.approve'],
    entity: 'payrolls',
    schema: z.object({ id, ruleReviewNote: note }),
    description:
      'Approve a manually checked payroll, locking its historical snapshot. A real ruleReviewNote is required; this does not register payment.',
  },
  'payroll.void': {
    permissions: ['payroll.approve'],
    entity: 'payrolls',
    schema: z.object({ id, reason: note }),
    description:
      'Void a payroll only when net paid is zero, retaining history and releasing allocations.',
  },
  'payment.create': {
    permissions: ['payment.write'],
    schema: z.object({
      payrollId: id,
      amountCents: amount,
      paidOn: date,
      method,
      reference: z.string().max(200).default(''),
    }),
    description:
      'Register an actual salary payment against an approved payroll. Supports partial payments, never overpayment. Do not invent a completed bank transfer.',
  },
  'payment.reverse': {
    permissions: ['payment.write'],
    entity: 'payments',
    schema: z.object({ id, reason: note, occurredOn: date }),
    description:
      'Reverse one original cash movement on occurredOn, with a reason, retaining the original payment.',
  },
  'onboarding.save': {
    permissions: ['person.write', 'application.write'],
    schema: z.object({
      origin: z.enum(['ipa', 'passport']),
      step: z
        .enum(['source', 'identity', 'application', 'checklist'])
        .default('identity'),
      data: agentOnboardingDataSchema,
    }),
    description:
      'Create a resumable worker onboarding draft from passport/IPA details typed by the user. It does not mark facts as reviewed or create a formal worker. User continues the review wizard directly from chat.',
  },
};

export const ENTITY_PERMISSION: Record<AgentEntity, string> = {
  people: 'person.read',
  applications: 'application.read',
  tasks: 'application.read',
  sites: 'site.read',
  assignments: 'site.read',
  timesheets: 'time.read',
  advances: 'finance.read',
  payrolls: 'finance.read',
  allocations: 'finance.read',
  payments: 'finance.read',
  records: 'record.read',
  documents: 'documents.read',
  timeline: 'timeline.read',
  tags: 'tag.read',
  members: 'member.read',
  audit: 'audit.read',
};
export function agentActions(ctx: HrContext) {
  return Object.entries(AGENT_ACTIONS)
    .filter(([, item]) =>
      item.permissions.every((p) => ctx.permissions.includes(p))
    )
    .map(([action, item]) => ({ action, description: item.description }));
}
export function agentEntities(ctx: HrContext) {
  return (Object.keys(ENTITY_PERMISSION) as AgentEntity[]).filter((entity) =>
    ctx.permissions.includes(ENTITY_PERMISSION[entity])
  );
}
export function describeAgentAction(ctx: HrContext, action: string) {
  const item = AGENT_ACTIONS[action];
  if (!item || !item.permissions.every((p) => ctx.permissions.includes(p)))
    throw new Error('Agent action is not available.');
  return {
    action,
    description: item.description,
    schema: z.toJSONSchema(item.schema, {
      io: 'input',
      unrepresentable: 'any',
    }),
  };
}
