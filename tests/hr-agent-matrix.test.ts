import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd();
const dir = await mkdtemp(join(tmpdir(), 'workpass-agent-matrix-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-test-secret',
  CONFIG_ENCRYPTION_KEY: 'isolated-test-encryption',
  HR_FILE_DIR: join(dir, 'files'),
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership, hrPerson } =
  await import('../src/config/db/hr-core-schema');
const { hrAdvance } = await import('../src/config/db/hr-operations-schema');
const { hrAgentProposal } = await import('../src/config/db/hr-agent-schema');
const { coreCommand, createCompany, getContext, getWorkspace } =
  await import('../src/modules/hr/core');
const {
  saveAgentConfiguration,
  createConversation,
  conversationView,
  cancelProposal,
} = await import('../src/server/hr/agent-store');
const {
  agentSnapshot,
  queryAgentRecords,
  getAgentRecord,
  prepareAgentAction,
  confirmAgentAction,
  referenceFor,
} = await import('../src/server/hr/agent-tools');
const { runAgentTurn, toolsFor } = await import('../src/server/hr/agent');
const { agentAttachment, uploadAgentAttachment } =
  await import('../src/server/hr/agent-attachments');
for (const id of [
  'owner',
  'other',
  'foreman',
  'hr',
  'caseworker',
  'finance',
  'employee',
  'newmember',
  'peer',
])
  await db()
    .insert(user)
    .values({ id, name: id, email: id + '@example.test' });
const a = await createCompany('owner', { name: 'QA Agent Matrix A' }),
  b = await createCompany('other', { name: 'QA Agent Matrix B' });
const admin = await getContext('owner', a.id),
  other = await getContext('other', b.id);
await coreCommand(admin, 'member.save', {
  email: 'foreman@example.test',
  role: 'foreman',
});
const foreman = await getContext('foreman', a.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Test Worker',
  passportNumber: 'TEST-P',
  passportExpiry: '2026-10-14',
});
const foreign = await coreCommand(other, 'person.save', {
  fullName: 'Other Worker',
});
process.chdir(dir);
after(async () => {
  process.chdir(project);
  await cleanupHrTest(dir, db());
});
const conversation = () => createConversation(admin, 'Test conversation');
const advanceData = {
  personId: person.id,
  amountCents: 50000,
  occurredOn: '2026-10-14',
  reason: 'Actual test request',
};

const { AGENT_ACTIONS, ENTITY_PERMISSION, agentActions, agentEntities } =
  await import('../src/server/hr/agent-catalog');
const { HR_ROLES } = await import('../src/config/hr/permissions');
const tables = await import('../src/config/db/hr-core-schema');
const moneyTables = await import('../src/config/db/hr-operations-schema');
const { hrOnboardingDraft } =
  await import('../src/config/db/hr-onboarding-schema');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { sql } = await import('drizzle-orm');
for (const role of ['hr', 'caseworker', 'finance'])
  await coreCommand(admin, 'member.save', {
    email: role + '@example.test',
    role,
  });
await coreCommand(admin, 'member.save', {
  email: 'peer@example.test',
  role: 'admin',
});
await coreCommand(admin, 'member.save', {
  email: 'employee@example.test',
  role: 'employee',
  personId: person.id,
});
const contexts = await Promise.all(
  HR_ROLES.map((role) => getContext(role === 'admin' ? 'owner' : role, a.id))
);
const peer = await getContext('peer', a.id);
const day = '2026-10-14';
const seen = new Set<string>();
const resultTables: Record<string, any> = {
  person: tables.hrPerson,
  application: tables.hrApplication,
  task: tables.hrTask,
  site: tables.hrSite,
  assignment: tables.hrAssignment,
  employment: tables.hrEmployment,
  record: tables.hrRecord,
  tag: tables.hrTag,
  member: tables.hrMembership,
  timesheet: moneyTables.hrTimesheet,
  advance: moneyTables.hrAdvance,
  payroll: moneyTables.hrPayroll,
  allocation: moneyTables.hrAllocation,
  payment: moneyTables.hrPayment,
  onboarding: hrOnboardingDraft,
};
async function getRow(table: any, id: string) {
  return (await db().select().from(table).where(eq(table.id, id)))[0];
}
async function prepare(
  action: string,
  data: Record<string, unknown>,
  ctx = admin
) {
  const chat = await createConversation(ctx, 'QA ' + action);
  return (
    await prepareAgentAction(
      ctx,
      chat.id,
      await agentSnapshot(ctx),
      { action, data },
      'en'
    )
  ).proposal;
}
// Every catalog action goes through cancellation, expiry, version rejection, confirmation and replay.
async function execute(
  action: string,
  data: Record<string, unknown>,
  type: string
) {
  const before = await agentSnapshot(admin);
  await assert.rejects(prepare(action, { ...data, qaUnknownField: true }));
  for (const field of [
    'id',
    'personId',
    'siteId',
    'applicationId',
    'advanceId',
    'payrollId',
    'foremanUserId',
    'assigneeUserId',
  ]) {
    if (data[field])
      await assert.rejects(prepare(action, { ...data, [field]: foreign.id }));
  }
  if (data.tagIds)
    await assert.rejects(prepare(action, { ...data, tagIds: [foreign.id] }));
  const entityTables: Record<string, any> = {
    people: tables.hrPerson,
    applications: tables.hrApplication,
    tasks: tables.hrTask,
    sites: tables.hrSite,
    assignments: tables.hrAssignment,
    records: tables.hrRecord,
    tags: tables.hrTag,
    members: tables.hrMembership,
    timesheets: moneyTables.hrTimesheet,
    advances: moneyTables.hrAdvance,
    payrolls: moneyTables.hrPayroll,
    allocations: moneyTables.hrAllocation,
    payments: moneyTables.hrPayment,
  };
  const target =
    data.id && AGENT_ACTIONS[action].entity
      ? [entityTables[AGENT_ACTIONS[action].entity!], String(data.id)]
      : action === 'person.tags.save'
        ? [tables.hrPerson, String(data.personId)]
        : ['payroll.allocate', 'payment.create'].includes(action)
          ? [moneyTables.hrPayroll, String(data.payrollId)]
          : null;
  if (target) {
    const [table, id] = target;
    const old = await getRow(table, id);
    const stale = await prepare(action, data);
    await db()
      .update(table)
      .set({ version: old.version + 1 })
      .where(eq(table.id, id));
    try {
      const changed = await agentSnapshot(admin);
      const failed = await confirmAgentAction(admin, stale.id, 1, 'en');
      assert.equal(
        failed.status,
        'failed',
        action + ': stale business version'
      );
      assert.deepEqual(await agentSnapshot(admin), changed);
    } finally {
      await db()
        .update(table)
        .set({ version: old.version })
        .where(eq(table.id, id));
    }
  }
  for (const ctx of contexts) {
    if (
      !AGENT_ACTIONS[action].permissions.every((p) =>
        ctx.permissions.includes(p)
      )
    )
      continue;
    const roleProposal = await prepare(action, data, ctx);
    await cancelProposal(ctx, roleProposal.id, 1);
  }
  const cancelled = await prepare(action, data);
  await cancelProposal(admin, cancelled.id, 1);
  await assert.rejects(
    confirmAgentAction(admin, cancelled.id, 1, 'en'),
    /proposalLocked/
  );
  const expired = await prepare(action, data);
  await db()
    .update(hrAgentProposal)
    .set({ expiresAt: Date.now() - 1 })
    .where(eq(hrAgentProposal.id, expired.id));
  await assert.rejects(
    confirmAgentAction(admin, expired.id, 1, 'en'),
    /proposalExpired/
  );
  const proposal = await prepare(action, data);
  assert.deepEqual(
    await agentSnapshot(admin),
    before,
    action + ': preparation cannot write business data'
  );
  for (const field of proposal.preview.fields) {
    assert.ok(field.label && field.value !== undefined);
    assert.ok(
      ![
        'version',
        'idempotencyKey',
        'advanceVersion',
        '__attachmentId',
      ].includes(field.name || '')
    );
  }
  const paths = (v: unknown, prefix = ''): string[] => {
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.entries(v).flatMap(([k, x]) =>
        paths(x, prefix ? prefix + '.' + k : k)
      );
    if (Array.isArray(v) && v.length && typeof v[0] === 'object')
      return v.flatMap((x, i) => paths(x, prefix + '.' + i));
    return v == null ? [] : [prefix];
  };
  assert.ok(
    !proposal.preview.actionLabel.startsWith('action_'),
    action + ': missing localized action title'
  );
  for (const path of paths(data)) {
    const field = proposal.preview.fields.find((f) => f.name === path);
    assert.ok(field, action + ': missing confirmation field ' + path);
    const value = path.split('.').reduce<any>((v, key) => v[key], data);
    const key = path.split('.').at(-1)!;
    if (key.endsWith('Cents'))
      assert.equal(
        field.value,
        'S$' +
          (value / 100).toLocaleString('en-SG', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })
      );
    else if (field.enumValue) assert.equal(field.enumValue, String(value));
    else if (
      [
        'personId',
        'siteId',
        'applicationId',
        'advanceId',
        'payrollId',
        'id',
      ].includes(key)
    ) {
      const entity = (
        {
          personId: 'people',
          siteId: 'sites',
          applicationId: 'applications',
          advanceId: 'advances',
          payrollId: 'payrolls',
          id: AGENT_ACTIONS[action].entity,
        } as Record<string, string | undefined>
      )[key];
      const row = entity
        ? (before[entity] as any[]).find((r) => r.id === value)
        : null;
      assert.equal(
        field.value,
        row ? referenceFor(before, entity!, row).label : String(value)
      );
    } else if (['foremanUserId', 'assigneeUserId'].includes(key)) {
      const member = (before.members as any[]).find((m) => m.userId === value);
      assert.equal(
        field.value,
        member ? member.name || member.email : String(value)
      );
    } else if (key === 'tagIds')
      assert.equal(
        field.value,
        value
          .map(
            (id: string) =>
              (before.tags as any[]).find((t) => t.id === id)?.name || id
          )
          .join(' · ')
      );
    else assert.equal(field.value, String(value));
  }
  const cents = proposal.preview.fields.filter((f) =>
    f.name?.endsWith('Cents')
  );
  for (const field of cents) assert.match(field.value, /^S\$[\d,]+\.\d{2}$/);
  for (const intruder of [peer, other]) {
    await assert.rejects(
      confirmAgentAction(intruder, proposal.id, 1, 'en'),
      /proposalMissing/
    );
    await assert.rejects(
      cancelProposal(intruder, proposal.id, 1),
      /proposalMissing/
    );
  }
  await assert.rejects(
    confirmAgentAction(admin, proposal.id, 99, 'en'),
    /changed/i
  );
  const confirmations = await Promise.allSettled([
    confirmAgentAction(admin, proposal.id, 1, 'en'),
    confirmAgentAction(admin, proposal.id, 1, 'en'),
  ]);
  assert.ok(
    confirmations.some(
      (r) => r.status === 'fulfilled' && r.value.status === 'completed'
    )
  );
  const done = await confirmAgentAction(admin, proposal.id, 1, 'en');
  const audit = await db()
    .select()
    .from(tables.hrAuditLog)
    .where(eq(tables.hrAuditLog.entityId, proposal.id));
  assert.equal(
    audit.filter(
      (r: { action: string }) => r.action === 'agent.action_confirmed'
    ).length,
    1,
    action + ': concurrent execution audit occurs once'
  );
  assert.equal(done.status, 'completed', action + ': ' + done.error);
  assert.ok(done.result?.id, action + ': missing result id');
  assert.equal(
    done.result?.reference?.type,
    type,
    action + ': wrong source type'
  );
  assert.equal(done.result?.reference?.id, done.result?.id);
  const row = await getRow(resultTables[type], done.result!.id);
  assert.ok(row, action + ': result link must resolve');
  assert.equal(row.companyId, a.id);
  const after = await agentSnapshot(admin);
  assert.deepEqual(
    await confirmAgentAction(admin, done.id, done.version, 'en'),
    done
  );
  assert.deepEqual(
    await agentSnapshot(admin),
    after,
    action + ': replay cannot write'
  );
  seen.add(action);
  return row;
}

test('all HR roles: every action allowlist, every entity read, foreign ids and actor fields', async () => {
  for (const ctx of contexts) {
    const snap = await agentSnapshot(ctx);
    const chat = await createConversation(ctx, 'QA permission matrix');
    const allowed = agentActions(ctx).map((x) => x.action);
    for (const [action, spec] of Object.entries(AGENT_ACTIONS)) {
      const expected = spec.permissions.every((p) =>
        ctx.permissions.includes(p)
      );
      assert.equal(allowed.includes(action), expected, ctx.role + ':' + action);
      if (!expected)
        await assert.rejects(
          prepareAgentAction(ctx, chat.id, snap, { action, data: {} }, 'en'),
          /not available/
        );
      else
        for (const field of [
          'companyId',
          'userId',
          'createdBy',
          'updatedBy',
          'version',
          'advanceVersion',
          'idempotencyKey',
          'sourceFileId',
          'permissionKey',
          '__attachmentId',
        ])
          await assert.rejects(
            prepareAgentAction(
              ctx,
              chat.id,
              snap,
              { action, data: { [field]: 'injected' } },
              'en'
            ),
            /reservedField/
          );
    }
    for (const [entity, permission] of Object.entries(ENTITY_PERMISSION)) {
      if (ctx.permissions.includes(permission)) {
        const result = queryAgentRecords(ctx, snap, { entity, limit: 1 });
        assert.ok(result.items.length <= 1);
        for (const item of result.items)
          assert.equal(
            getAgentRecord(ctx, snap, {
              entity,
              id: (item as unknown as { id: string }).id,
            }).reference.id,
            item.link.id
          );
        assert.throws(
          () => getAgentRecord(ctx, snap, { entity, id: foreign.id }),
          /recordMissing/
        );
      } else {
        assert.throws(
          () => queryAgentRecords(ctx, snap, { entity }),
          /notAllowed/
        );
        assert.throws(
          () => getAgentRecord(ctx, snap, { entity, id: person.id }),
          /notAllowed/
        );
      }
    }
    assert.deepEqual(
      agentEntities(ctx).sort(),
      Object.entries(ENTITY_PERMISSION)
        .filter(([, p]) => ctx.permissions.includes(p))
        .map(([e]) => e)
        .sort()
    );
    assert.ok(
      !toolsFor(ctx).some((t) => /confirm|execute/.test(t.function.name))
    );
  }
});

test('all catalog actions execute through immutable confirmation cards with resolving source links', async (t) => {
  let site: any,
    app: any,
    tag: any,
    time: any,
    advance: any,
    payroll: any,
    allocation: any,
    payment: any;
  await t.test('person.save', async () => {
    await execute(
      'person.save',
      {
        id: person.id,
        occupation: 'QA welder',
        changeReason: 'QA explicit correction',
      },
      'person'
    );
  });
  await t.test('site.save', async () => {
    site = await execute(
      'site.save',
      { name: 'QA site', foremanUserId: 'foreman' },
      'site'
    );
  });
  await t.test('assignment.save', async () => {
    await execute(
      'assignment.save',
      {
        personId: person.id,
        siteId: site.id,
        foremanUserId: 'foreman',
        startOn: '2026-10-01',
        endOn: '2099-12-31',
      },
      'assignment'
    );
  });
  await t.test('application.save', async () => {
    app = await execute(
      'application.save',
      {
        personId: person.id,
        employerName: 'QA Employer',
        ipaExpiry: '2026-11-01',
      },
      'application'
    );
  });
  await t.test('application.transition', async () => {
    app = await execute(
      'application.transition',
      { id: app.id, status: 'ipa_approved', occurredOn: day },
      'application'
    );
  });
  await t.test('application.extendIpa', async () => {
    await execute(
      'application.extendIpa',
      {
        id: app.id,
        ipaExpiry: '2026-12-01',
        reference: 'QA INTERNAL RECORD',
        reason: 'QA confirmed extension',
      },
      'application'
    );
  });
  await t.test('task.save', async () => {
    await execute(
      'task.save',
      {
        personId: person.id,
        applicationId: app.id,
        title: 'QA follow up',
        assigneeUserId: 'caseworker',
      },
      'task'
    );
  });
  await t.test('employment.save', async () => {
    await execute(
      'employment.save',
      {
        personId: person.id,
        applicationId: app.id,
        employerName: 'QA Employer',
        startOn: day,
      },
      'employment'
    );
  });
  await t.test('record.save', async () => {
    await execute(
      'record.save',
      { personId: person.id, kind: 'passport', title: 'QA passport evidence' },
      'record'
    );
  });
  await t.test('tag.save', async () => {
    tag = await execute('tag.save', { name: 'QA category' }, 'tag');
  });
  await t.test('person.tags.save', async () => {
    await execute(
      'person.tags.save',
      {
        personId: person.id,
        tagIds: [tag.id],
        changeReason: 'QA categorization',
      },
      'person'
    );
  });
  await t.test('member.save', async () => {
    await execute(
      'member.save',
      { email: 'newmember@example.test', role: 'hr' },
      'member'
    );
  });
  await t.test('time.save', async () => {
    time = await execute(
      'time.save',
      {
        personId: person.id,
        siteId: site.id,
        date: day,
        startTime: '08:00',
        endTime: '17:00',
        breakMinutes: 60,
        normalMinutes: 480,
      },
      'timesheet'
    );
  });
  await t.test('time.submit', async () => {
    time = await execute('time.submit', { id: time.id }, 'timesheet');
  });
  await t.test('time.reject', async () => {
    time = await execute(
      'time.reject',
      { id: time.id, reason: 'QA correction needed' },
      'timesheet'
    );
  });
  // Rejected entries must be edited back into draft before resubmission.
  await execute(
    'time.save',
    {
      id: time.id,
      personId: person.id,
      siteId: site.id,
      date: day,
      normalMinutes: 450,
      changeReason: 'QA corrected time',
    },
    'timesheet'
  );
  await execute('time.submit', { id: time.id }, 'timesheet');
  await t.test('time.approve', async () => {
    await execute('time.approve', { id: time.id }, 'timesheet');
  });
  await t.test('time.void', async () => {
    await execute('time.void', { id: time.id, reason: 'QA void' }, 'timesheet');
  });
  await t.test('advance.create', async () => {
    advance = await execute(
      'advance.create',
      { ...advanceData, amountCents: 50000 },
      'advance'
    );
  });
  await t.test('advance.save', async () => {
    advance = await execute(
      'advance.save',
      { id: advance.id, amountCents: 60000, reason: 'QA corrected amount' },
      'advance'
    );
  });
  await t.test('advance.disburse', async () => {
    await direct('advance.approve', {
      id: advance.id,
      version: advance.version,
      reason: 'Independent synthetic review',
    });
    payment = await execute(
      'advance.disburse',
      {
        id: advance.id,
        occurredOn: day,
        method: 'cash',
        reference: 'QA bookkeeping only',
      },
      'payment'
    );
  });
  await t.test('advance.refund', async () => {
    await execute(
      'advance.refund',
      {
        id: advance.id,
        amountCents: 10000,
        occurredOn: day,
        method: 'cash',
        reason: 'QA refund bookkeeping',
      },
      'payment'
    );
  });
  await t.test('payroll.create', async () => {
    payroll = await execute(
      'payroll.create',
      {
        personId: person.id,
        period: '2026-10',
        lines: [{ type: 'earning', label: 'QA basic', amountCents: 100000 }],
      },
      'payroll'
    );
  });
  await t.test('payroll.save', async () => {
    await execute(
      'payroll.save',
      {
        id: payroll.id,
        lines: [
          { type: 'earning', label: 'QA basic', amountCents: 120000 },
          { type: 'deduction', label: 'QA deduction', amountCents: 10000 },
        ],
      },
      'payroll'
    );
  });
  await t.test('payroll.allocate', async () => {
    allocation = await execute(
      'payroll.allocate',
      { payrollId: payroll.id, advanceId: advance.id, amountCents: 20000 },
      'allocation'
    );
  });
  await t.test('payroll.unallocate', async () => {
    await execute(
      'payroll.unallocate',
      { id: allocation.id, reason: 'QA release reservation' },
      'allocation'
    );
  });
  await t.test('payroll.approve', async () => {
    // Maker-checker: the agent (acting as admin) made the draft above, so it
    // approves an independent draft prepared by another admin instead.
    payroll = await operationsCommand(peer, 'payroll.create', {
      personId: person.id,
      period: '2026-09',
      lines: [{ type: 'earning', label: 'QA basic', amountCents: 120000 }],
      idempotencyKey: 'qa-' + crypto.randomUUID(),
    });
    await execute(
      'payroll.approve',
      { id: payroll.id, ruleReviewNote: 'QA manually checked fixture' },
      'payroll'
    );
  });
  await t.test('payment.create', async () => {
    payment = await execute(
      'payment.create',
      {
        payrollId: payroll.id,
        amountCents: 30000,
        paidOn: day,
        method: 'cash',
        reference: 'QA partial salary bookkeeping',
      },
      'payment'
    );
  });
  await t.test('payment.reverse', async () => {
    await execute(
      'payment.reverse',
      { id: payment.id, occurredOn: day, reason: 'QA reversal bookkeeping' },
      'payment'
    );
  });
  await t.test('payroll.void', async () => {
    await execute(
      'payroll.void',
      { id: payroll.id, reason: 'QA unpaid payroll void' },
      'payroll'
    );
  });
  const draft = await execute('advance.create', advanceData, 'advance');
  await t.test('advance.void', async () => {
    await execute(
      'advance.void',
      { id: draft.id, reason: 'QA unpaid advance void' },
      'advance'
    );
  });
  await t.test('onboarding.save', async () => {
    const row = await execute(
      'onboarding.save',
      { origin: 'passport', data: { person: { fullName: 'QA Draft Worker' } } },
      'onboarding'
    );
    assert.equal(JSON.parse(row.dataJson).review.identityConfirmed, false);
  });
  assert.deepEqual(
    [...seen].sort(),
    Object.keys(AGENT_ACTIONS)
      .filter((action) => !action.startsWith('notification.'))
      .sort(),
    'business catalog actions require explicit execution coverage; notification actions have a separate complete matrix in hr-notifications.test.ts'
  );
});

async function failsWithoutWrites(
  action: string,
  data: Record<string, unknown>
) {
  const proposal = await prepare(action, data);
  const before = await agentSnapshot(admin);
  const done = await confirmAgentAction(admin, proposal.id, 1, 'en');
  assert.equal(done.status, 'failed', action);
  assert.ok(done.error);
  assert.equal(done.result, undefined);
  assert.deepEqual(
    await agentSnapshot(admin),
    before,
    action + ': failed command must roll back'
  );
  await assert.rejects(
    confirmAgentAction(admin, done.id, done.version, 'en'),
    /proposalLocked/
  );
}
async function direct(action: string, data: Record<string, unknown>) {
  // Legacy payroll approval is maker-checker: an independent admin approves.
  return operationsCommand(
    ['payroll.approve', 'advance.approve'].includes(action) ? peer : admin,
    action,
    {
      ...data,
      idempotencyKey: 'qa-' + crypto.randomUUID(),
    }
  );
}
async function draftPayroll(period: string) {
  return direct('payroll.create', {
    personId: person.id,
    period,
    lines: [{ type: 'earning', label: 'QA', amountCents: 100000 }],
  });
}

test('Agent business prerequisites fail atomically, with a locked failed card and no source link', async () => {
  const app = await coreCommand(admin, 'application.save', {
    personId: person.id,
    employerName: 'QA failure company',
  });
  await failsWithoutWrites('application.transition', {
    id: app.id,
    status: 'card_received',
    occurredOn: day,
  });
  await failsWithoutWrites('application.extendIpa', {
    id: app.id,
    ipaExpiry: '2027-01-01',
    reference: 'QA',
    reason: 'QA invalid stage',
  });
  await failsWithoutWrites('member.save', {
    email: 'unregistered@example.test',
    role: 'hr',
  });
  const archived = await coreCommand(admin, 'tag.save', {
    name: 'QA archived',
    archived: true,
  });
  await failsWithoutWrites('person.tags.save', {
    personId: person.id,
    tagIds: [archived.id],
  });
  await failsWithoutWrites('person.tags.save', {
    personId: person.id,
    tagIds: [archived.id, archived.id],
  });
  await failsWithoutWrites('tag.save', { name: 'QA archived' });
  await failsWithoutWrites('record.save', {
    personId: person.id,
    kind: 'salary_terms',
    title: 'QA missing application',
  });
  const site = (await getWorkspace(admin)).sites[0];
  const time = await direct('time.save', {
    personId: person.id,
    siteId: site.id,
    date: '2026-10-15',
    normalMinutes: 480,
    otMinutes: 0,
  });
  await failsWithoutWrites('time.approve', { id: time.id });
  await failsWithoutWrites('time.reject', {
    id: time.id,
    reason: 'QA not submitted',
  });
  await direct('time.submit', { id: time.id, version: 1 });
  await failsWithoutWrites('time.submit', { id: time.id });
  await failsWithoutWrites('time.save', {
    id: time.id,
    personId: person.id,
    siteId: site.id,
    date: '2026-10-15',
    normalMinutes: 500,
  });
  const advance = await direct('advance.create', advanceData);
  await failsWithoutWrites('advance.refund', {
    id: advance.id,
    amountCents: 1,
    occurredOn: day,
    method: 'cash',
    reason: 'QA not paid',
  });
  await failsWithoutWrites('advance.disburse', {
    id: advance.id,
    occurredOn: day,
    method: 'cash',
  });
  await direct('advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent synthetic review',
  });
  await direct('advance.disburse', {
    id: advance.id,
    version: 2,
    occurredOn: day,
    method: 'cash',
  });
  for (const action of ['advance.save', 'advance.void'])
    await failsWithoutWrites(action, {
      id: advance.id,
      reason: 'QA already disbursed',
    });
  await failsWithoutWrites('advance.disburse', {
    id: advance.id,
    occurredOn: day,
    method: 'cash',
  });
  await failsWithoutWrites('advance.refund', {
    id: advance.id,
    amountCents: 50001,
    occurredOn: day,
    method: 'cash',
    reason: 'QA exceeds balance',
  });
  const payroll = await draftPayroll('2027-01');
  await failsWithoutWrites('payment.create', {
    payrollId: payroll.id,
    amountCents: 1,
    paidOn: day,
    method: 'cash',
  });
  await failsWithoutWrites('payroll.allocate', {
    payrollId: payroll.id,
    advanceId: advance.id,
    amountCents: 50001,
  });
  const allocation = await direct('payroll.allocate', {
    payrollId: payroll.id,
    advanceId: advance.id,
    amountCents: 50000,
    version: 1,
    advanceVersion: 3,
  });
  await failsWithoutWrites('advance.refund', {
    id: advance.id,
    amountCents: 1,
    occurredOn: day,
    method: 'cash',
    reason: 'QA reserved funds',
  });
  await direct('payroll.approve', {
    id: payroll.id,
    version: 2,
    ruleReviewNote: 'QA checked',
  });
  await failsWithoutWrites('payroll.unallocate', {
    id: allocation.id,
    reason: 'QA settled allocation',
  });
  await failsWithoutWrites('payroll.save', {
    id: payroll.id,
    lines: [{ type: 'earning', label: 'QA', amountCents: 200000 }],
  });
  await failsWithoutWrites('payroll.approve', {
    id: payroll.id,
    ruleReviewNote: 'QA duplicate approval',
  });
  await failsWithoutWrites('payment.create', {
    payrollId: payroll.id,
    amountCents: 50001,
    paidOn: day,
    method: 'cash',
  });
  const paid = await direct('payment.create', {
    payrollId: payroll.id,
    amountCents: 20000,
    paidOn: day,
    method: 'cash',
    version: 3,
  });
  await failsWithoutWrites('payroll.void', {
    id: payroll.id,
    reason: 'QA still paid',
  });
  const reversal = await direct('payment.reverse', {
    id: paid.id,
    version: 1,
    occurredOn: day,
    reason: 'QA reversal',
  });
  await failsWithoutWrites('payment.reverse', {
    id: paid.id,
    occurredOn: day,
    reason: 'QA already reversed',
  });
  await failsWithoutWrites('payment.reverse', {
    id: reversal.id,
    occurredOn: day,
    reason: 'QA reversal of reversal',
  });
});

test('Agent advance disbursement requires independent prior approval', async () => {
  const advance = await direct('advance.create', {
    ...advanceData,
    amountCents: 1000,
    reason: 'Synthetic agent approval fixture',
  });
  await failsWithoutWrites('advance.disburse', {
    id: advance.id,
    occurredOn: day,
    method: 'cash',
  });
  await direct('advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent synthetic review',
  });
  const card = await prepare('advance.disburse', {
    id: advance.id,
    occurredOn: day,
    method: 'cash',
  });
  const done = await confirmAgentAction(admin, card.id, 1, 'en');
  assert.equal(done.status, 'completed', done.error);
  assert.equal(
    (await getRow(moneyTables.hrAdvance, advance.id)).status,
    'disbursed'
  );
  assert.deepEqual(
    await confirmAgentAction(admin, done.id, done.version, 'en'),
    done
  );
});

test('different Agent proposals compete for real payroll and advance balances', async () => {
  const advance = await direct('advance.create', {
    ...advanceData,
    amountCents: 50000,
  });
  await direct('advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent synthetic review',
  });
  await direct('advance.disburse', {
    id: advance.id,
    version: 2,
    occurredOn: day,
    method: 'cash',
  });
  const p1 = await draftPayroll('2027-02'),
    p2 = await draftPayroll('2027-03');
  const allocationCards = await Promise.all(
    [p1, p2].map((p) =>
      prepare('payroll.allocate', {
        payrollId: p.id,
        advanceId: advance.id,
        amountCents: 40000,
      })
    )
  );
  const allocations = await Promise.all(
    allocationCards.map((p) => confirmAgentAction(admin, p.id, 1, 'en'))
  );
  assert.deepEqual(allocations.map((p) => p.status).sort(), [
    'completed',
    'failed',
  ]);
  assert.equal(
    (await getRow(moneyTables.hrAdvance, advance.id)).allocatedCents,
    40000
  );
  const payroll = await draftPayroll('2027-04');
  await direct('payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'QA manual review',
  });
  const paymentCards = await Promise.all(
    [1, 2].map(() =>
      prepare('payment.create', {
        payrollId: payroll.id,
        amountCents: 70000,
        paidOn: day,
        method: 'cash',
      })
    )
  );
  const payments = await Promise.all(
    paymentCards.map((p) => confirmAgentAction(admin, p.id, 1, 'en'))
  );
  assert.deepEqual(payments.map((p) => p.status).sort(), [
    'completed',
    'failed',
  ]);
  assert.equal(
    (await getRow(moneyTables.hrPayroll, payroll.id)).paidCents,
    70000
  );
});

test('confirmation binds fresh role and active membership, including stale contexts and role change during model completion', async () => {
  const ctx = contexts.find((c) => c.role === 'hr')!;
  const proposal = await prepare(
    'person.save',
    {
      id: person.id,
      occupation: 'QA must not persist',
      changeReason: 'QA revoked actor',
    },
    ctx
  );
  const old = await getRow(hrMembership, ctx.membershipId);
  try {
    await db()
      .update(hrMembership)
      .set({ role: 'finance', version: old.version + 1 })
      .where(eq(hrMembership.id, old.id));
    await assert.rejects(
      confirmAgentAction(
        await getContext(ctx.userId, a.id),
        proposal.id,
        1,
        'en'
      ),
      /proposalMissing/
    );
    await assert.rejects(
      confirmAgentAction(ctx, proposal.id, 1, 'en'),
      /permission|changed/i
    );
    assert.equal(
      (await getRow(hrAgentProposal, proposal.id)).status,
      'pending'
    );
    await db()
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, old.id));
    await assert.rejects(getContext(ctx.userId, a.id));
    await assert.rejects(confirmAgentAction(ctx, proposal.id, 1, 'en'));
  } finally {
    await db()
      .update(hrMembership)
      .set({ role: old.role, active: old.active, version: old.version })
      .where(eq(hrMembership.id, old.id));
  }
  await saveAgentConfiguration(admin, {
    enabled: true,
    source: 'company',
    model: 'deepseek-flash',
    apiKey: 'fake-qa-only',
    version: 0,
  });
  const chat = await conversation();
  const owner = await getRow(hrMembership, admin.membershipId);
  try {
    await assert.rejects(
      runAgentTurn(
        admin,
        {
          conversationId: chat.id,
          version: 1,
          requestKey: 'qa-role-change-mid-turn',
          message: 'QA query',
        },
        'en',
        {
          complete: async () => {
            await db()
              .update(hrMembership)
              .set({ role: 'foreman', version: owner.version + 1 })
              .where(eq(hrMembership.id, owner.id));
            return {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'x',
                  type: 'function',
                  function: {
                    name: 'prepare_action',
                    arguments: JSON.stringify({
                      action: 'advance.create',
                      data: advanceData,
                    }),
                  },
                },
              ],
            };
          },
        }
      ),
      /notAllowed/
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrAgentProposal)
          .where(eq(hrAgentProposal.conversationId, chat.id))
      ).length,
      0
    );
  } finally {
    await db()
      .update(hrMembership)
      .set({ role: owner.role, version: owner.version })
      .where(eq(hrMembership.id, owner.id));
  }
});

test('real SQLite failures roll back business batches and lock committed outcomes needing review', async () => {
  const failed = await prepare('advance.create', advanceData);
  const before = await agentSnapshot(admin);
  await db().run(
    sql.raw(
      "CREATE TRIGGER qa_fail_timeline BEFORE INSERT ON hr_timeline BEGIN SELECT RAISE(ABORT, 'QA timeline failure'); END"
    )
  );
  try {
    const result = await confirmAgentAction(admin, failed.id, 1, 'en');
    assert.equal(result.status, 'failed');
    assert.deepEqual(await agentSnapshot(admin), before);
  } finally {
    await db().run(sql.raw('DROP TRIGGER qa_fail_timeline'));
  }
  const partial = await prepare('advance.create', advanceData);
  const advancesBefore = (await db().select().from(hrAdvance)).length;
  await db().run(
    sql.raw(
      "CREATE TRIGGER qa_fail_agent_result BEFORE INSERT ON hr_audit_log WHEN NEW.action = 'agent.action_confirmed' BEGIN SELECT RAISE(ABORT, 'QA result failure'); END"
    )
  );
  try {
    await assert.rejects(
      confirmAgentAction(admin, partial.id, 1, 'en'),
      /executionNeedsReview/
    );
    assert.equal(
      (await db().select().from(hrAdvance)).length,
      advancesBefore + 1
    );
    const row = await getRow(hrAgentProposal, partial.id);
    assert.equal(row.status, 'executing');
    assert.equal(row.resultJson, null);
    await assert.rejects(
      confirmAgentAction(admin, partial.id, row.version, 'en'),
      /proposalLocked/
    );
    assert.equal(
      (await db().select().from(hrAdvance)).length,
      advancesBefore + 1
    );
  } finally {
    await db().run(sql.raw('DROP TRIGGER qa_fail_agent_result'));
  }
});

function qaPdf() {
  const lines = [
    "EMPLOYER'S COPY",
    'NAME OF FOREIGN WORKER DEMO WORKER',
    'WORK PERMIT NO. 012345678',
    'PASSPORT NO. DEMO12345',
    'DATE OF APPLICATION 15 SEP 2026',
  ];
  const stream = `BT /F1 12 Tf 50 750 Td ${lines.map((line, i) => `${i ? '0 -20 Td ' : ''}(${line}) Tj`).join('\n')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [i, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}

test('read dispatch executes query/get/open/deadlines/describe with real scoped data and source references', async () => {
  const chat = await conversation();
  const before = await agentSnapshot(admin);
  const requests = [
    ['query_records', { entity: 'people', search: 'Test', limit: 1 }],
    ['get_record', { entity: 'people', id: person.id }],
    ['open_record', { entity: 'people', id: person.id }],
    ['query_deadlines', { personId: person.id, days: 365 }],
    ['describe_action', { action: 'advance.create' }],
    ['get_record', { entity: 'people', id: foreign.id }],
  ] as const;
  let step = 0;
  const result = await runAgentTurn(
    admin,
    {
      conversationId: chat.id,
      version: 1,
      requestKey: 'qa-all-read-dispatch',
      message: 'QA read only',
    },
    'en',
    {
      complete: async (_config, messages) => {
        if (step++ === 0)
          return {
            role: 'assistant',
            content: null,
            tool_calls: requests.map(([name, args], i) => ({
              id: String(i),
              type: 'function' as const,
              function: { name, arguments: JSON.stringify(args) },
            })),
          };
        const results = messages
          .filter((m) => m.role === 'tool')
          .map((m) => JSON.parse(m.content!));
        assert.equal(results[0].items[0].id, person.id);
        assert.equal(results[1].record.id, person.id);
        assert.equal(results[2].reference.id, person.id);
        assert.ok(results[3].items.every((i: any) => i.personId === person.id));
        assert.equal(results[4].action, 'advance.create');
        assert.ok(results[5].error);
        assert.ok(!JSON.stringify(results).includes(foreign.fullName));
        return { role: 'assistant', content: 'QA read results' };
      },
    }
  );
  assert.deepEqual(
    result.messages.at(-1)?.toolRuns?.map((r) => r.ok),
    [true, true, true, true, true, false]
  );
  assert.ok(
    result.messages
      .at(-1)
      ?.references?.some((r) => r.type === 'person' && r.id === person.id)
  );
  assert.equal(result.proposals.length, 0);
  assert.deepEqual(await agentSnapshot(admin), before);
  await assert.rejects(
    runAgentTurn(
      admin,
      {
        conversationId: chat.id,
        version: 1,
        requestKey: 'qa-all-read-dispatch',
        message: 'different contents',
      },
      'en'
    ),
    /changed/
  );
  for (const args of [
    { entity: 'people', limit: 31 },
    { entity: 'people', offset: -1 },
    { entity: 'people', companyId: b.id },
    { entity: 'people', from: 'invalid' },
    { entity: 'people', personId: foreign.id },
  ])
    assert.throws(() => queryAgentRecords(admin, before, args));
});

test('PDF originals are byte preserved; actor/company/role/expiry isolation and manual review injection hold', async () => {
  const { attachmentFile } = await import('../src/server/hr/agent-attachments');
  const { hrAgentAttachment } =
    await import('../src/config/db/hr-agent-schema');
  const { hrOnboardingFile } =
    await import('../src/config/db/hr-onboarding-file-schema');
  const { readFile } = await import('node:fs/promises');
  const { filePath } = await import('../src/server/hr/documents');
  const chat = await conversation(),
    bytes = qaPdf();
  const uploaded = await uploadAgentAttachment(
    admin,
    chat.id,
    new File([bytes], 'QA-ipa.pdf', { type: 'application/pdf' })
  );
  const source = await agentAttachment(admin, uploaded.id, chat.id);
  assert.deepEqual(
    new Uint8Array(await (await attachmentFile(source)).arrayBuffer()),
    bytes
  );
  for (const intruder of [peer, other])
    await assert.rejects(agentAttachment(intruder, uploaded.id, chat.id));
  await db()
    .update(hrAgentAttachment)
    .set({ expiresAt: Date.now() - 1 })
    .where(eq(hrAgentAttachment.id, uploaded.id));
  await assert.rejects(
    agentAttachment(admin, uploaded.id, chat.id),
    /attachmentMissing/
  );
  await db()
    .update(hrAgentAttachment)
    .set({ expiresAt: source.expiresAt })
    .where(eq(hrAgentAttachment.id, uploaded.id));
  const base = {
    origin: 'ipa',
    data: {
      person: { fullName: 'QA PDF Draft' },
      application: { employerName: 'QA Company' },
    },
  };
  for (const injected of [
    { ...base, data: { ...base.data, review: { identityConfirmed: true } } },
    {
      ...base,
      data: {
        ...base.data,
        person: {
          fullName: 'QA PDF Draft',
          review: { identityConfirmed: true },
          companyId: b.id,
          userId: 'other',
        },
      },
    },
  ])
    await assert.rejects(
      prepareAgentAction(
        admin,
        chat.id,
        await agentSnapshot(admin),
        { action: 'onboarding.save', data: injected },
        'en',
        uploaded.id
      )
    );
  const proposal = await prepareAgentAction(
    admin,
    chat.id,
    await agentSnapshot(admin),
    { action: 'onboarding.save', data: base },
    'en',
    uploaded.id
  );
  const done = await confirmAgentAction(admin, proposal.proposal.id, 1, 'en');
  assert.equal(done.status, 'completed');
  const draft = await getRow(hrOnboardingDraft, done.result!.id!);
  assert.equal(draft.companyId, a.id);
  assert.equal(draft.createdBy, admin.userId);
  assert.equal(draft.status, 'draft');
  assert.deepEqual(JSON.parse(draft.dataJson).review, {
    identityConfirmed: false,
    applicationConfirmed: false,
    checklistConfirmed: false,
  });
  const retained = await getRow(hrOnboardingFile, draft.sourceFileId);
  assert.deepEqual(
    new Uint8Array(await readFile(filePath(retained.storageKey))),
    bytes
  );
  // A valid PDF exactly at the size limit is accepted; +1 byte and wrong MIME are rejected.
  const boundary = new Uint8Array(8 * 1024 * 1024);
  boundary.fill(32);
  boundary.set(bytes);
  await uploadAgentAttachment(
    admin,
    chat.id,
    new File([boundary], 'QA-limit.pdf', { type: 'application/pdf' })
  );
  for (const file of [
    new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'QA-big.pdf', {
      type: 'application/pdf',
    }),
    new File([bytes], 'QA-mime.pdf', { type: 'image/png' }),
    new File(['%PDF-broken'], 'QA-broken.pdf', { type: 'application/pdf' }),
  ])
    await assert.rejects(uploadAgentAttachment(admin, chat.id, file));
});

test('a missing retained PDF fails the proposal before any onboarding draft is saved', async () => {
  const { unlink } = await import('node:fs/promises');
  const { filePath } = await import('../src/server/hr/documents');
  const chat = await conversation();
  const uploaded = await uploadAgentAttachment(
    admin,
    chat.id,
    new File([qaPdf()], 'QA-lost-source.pdf', { type: 'application/pdf' })
  );
  const file = await agentAttachment(admin, uploaded.id, chat.id);
  const proposal = await prepareAgentAction(
    admin,
    chat.id,
    await agentSnapshot(admin),
    {
      action: 'onboarding.save',
      data: {
        origin: 'ipa',
        data: { person: { fullName: 'QA Partial Draft' } },
      },
    },
    'en',
    uploaded.id
  );
  await unlink(filePath(file.storageKey));
  const before = (await db().select().from(hrOnboardingDraft)).length;
  const peopleBefore = (await db().select().from(hrPerson)).length;
  const failed = await confirmAgentAction(admin, proposal.proposal.id, 1, 'en');
  assert.equal(failed.status, 'failed');
  assert.ok(failed.error);
  assert.equal((await db().select().from(hrOnboardingDraft)).length, before);
  assert.equal((await db().select().from(hrPerson)).length, peopleBefore);
});

test('a source file that cannot be staged after the draft save reverts the draft and fails the proposal', async () => {
  const { hrAgentAttachment } =
    await import('../src/config/db/hr-agent-schema');
  const chat = await conversation();
  const uploaded = await uploadAgentAttachment(
    admin,
    chat.id,
    new File([qaPdf()], 'QA-unstageable.pdf', { type: 'application/pdf' })
  );
  const proposal = await prepareAgentAction(
    admin,
    chat.id,
    await agentSnapshot(admin),
    {
      action: 'onboarding.save',
      data: {
        origin: 'ipa',
        data: { person: { fullName: 'QA Unstaged Draft' } },
      },
    },
    'en',
    uploaded.id
  );
  // The file is readable, but staging refuses it once the draft exists.
  await db()
    .update(hrAgentAttachment)
    .set({ kind: 'passport' })
    .where(eq(hrAgentAttachment.id, uploaded.id));
  const before = (await db().select().from(hrOnboardingDraft)).length;
  const failed = await confirmAgentAction(admin, proposal.proposal.id, 1, 'en');
  assert.equal(failed.status, 'failed');
  assert.equal(
    (await db().select().from(hrOnboardingDraft)).length,
    before,
    'No draft claims an IPA original that was never stored'
  );
  const reverted = await db()
    .select()
    .from(tables.hrAuditLog)
    .where(eq(tables.hrAuditLog.action, 'onboarding.save.reverted'));
  assert.equal(reverted.length, 1);
  // The chat attachment is still there for a new proposal.
  assert.ok(await agentAttachment(admin, uploaded.id, chat.id));
});

test('authorized finance, HR, caseworker and assigned foreman confirmations execute real services', async () => {
  for (const role of ['hr', 'caseworker']) {
    const ctx = contexts.find((c) => c.role === role)!;
    const p = await prepare(
      'person.save',
      {
        id: person.id,
        occupation: 'QA ' + role,
        changeReason: 'QA role confirmation',
      },
      ctx
    );
    const result = await confirmAgentAction(ctx, p.id, 1, 'en');
    assert.equal(result.status, 'completed');
    assert.equal((await getRow(hrPerson, person.id)).occupation, 'QA ' + role);
  }
  const finance = contexts.find((c) => c.role === 'finance')!;
  const p = await prepare('advance.create', advanceData, finance);
  const result = await confirmAgentAction(finance, p.id, 1, 'en');
  assert.equal(result.status, 'completed');
  assert.equal(
    (await getRow(hrAdvance, result.result!.id!)).createdBy,
    finance.userId
  );
  const site = (await getWorkspace(admin)).sites[0];
  const f = await prepare(
    'time.save',
    {
      personId: person.id,
      siteId: site.id,
      date: '2026-10-16',
      normalMinutes: 480,
    },
    foreman
  );
  const time = await confirmAgentAction(foreman, f.id, 1, 'en');
  assert.equal(time.status, 'completed');
  const submitted = await prepare(
    'time.submit',
    { id: time.result!.id! },
    foreman
  );
  assert.equal(
    (await confirmAgentAction(foreman, submitted.id, 1, 'en')).status,
    'completed'
  );
  const voidCard = await prepare(
    'time.void',
    { id: time.result!.id!, reason: 'QA forbidden foreman void submitted' },
    foreman
  );
  assert.equal(
    (await confirmAgentAction(foreman, voidCard.id, 1, 'en')).status,
    'failed'
  );
  const before = await agentSnapshot(foreman);
  await assert.rejects(
    prepare(
      'time.save',
      {
        personId: person.id,
        siteId: site.id,
        date: '2100-01-01',
        normalMinutes: 480,
      },
      foreman
    )
  );
  assert.deepEqual(await agentSnapshot(foreman), before);
  const caseworker = contexts.find((c) => c.role === 'caseworker')!;
  for (const kind of ['medical', 'salary_change'])
    await assert.rejects(
      prepare(
        'record.save',
        { personId: person.id, kind, title: 'QA sensitive' },
        caseworker
      ),
      /Permission denied/
    );
});

test('Codex CLI adapter rejects native tool events and invalid JSON using isolated executable fixtures', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { callCodexLuna } = await import('../src/server/hr/agent-codex');
  const { readdir } = await import('node:fs/promises');
  const fake = join(dir, 'qa-codex.cjs');
  const old = {
    provider: process.env.HR_AGENT_PROVIDER,
    command: process.env.HR_CODEX_COMMAND,
    commandArgs: process.env.HR_CODEX_COMMAND_ARGS,
    sentinel: process.env.QA_PRIVATE_SENTINEL,
  };
  process.env.HR_AGENT_PROVIDER = 'codex';
  process.env.HR_CODEX_COMMAND = process.execPath;
  process.env.HR_CODEX_COMMAND_ARGS = JSON.stringify([fake]);
  process.env.QA_PRIVATE_SENTINEL = 'must-not-reach-child';
  const script = (body: string) =>
    `#!${process.execPath}\nconst fs = require('node:fs'); const args = process.argv.slice(2); let input = ''; process.stdin.on('data', b => input += b); process.stdin.on('end', () => { ${body} });\n`;
  const config = { apiKey: 'unused', model: 'unused' };
  const tempBefore = (await readdir(tmpdir()))
    .filter((n) => n.startsWith('workpass-luna-'))
    .sort();
  try {
    await writeFile(
      fake,
      script(
        `if (process.env.QA_PRIVATE_SENTINEL || !args.includes('read-only') || !args.includes('--ignore-user-config') || !args.includes('shell_tool') || !args.includes('plugins') || !args.includes('multi_agent') || !args.includes('gpt-6-luna') || !input.includes('serverConversation')) process.exit(7); fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({role:'assistant',content:'QA fixture',tool_calls:[]}));`
      ),
      { mode: 0o700 }
    );
    assert.equal(
      (
        await callCodexLuna(
          config,
          [{ role: 'user', content: 'QA virtual query' }],
          toolsFor(admin)
        )
      ).content,
      'QA fixture'
    );
    await writeFile(
      fake,
      script(
        `process.stdout.write(JSON.stringify({item:{type:'command_execution'}})+'\\n'); setTimeout(()=>process.exit(0), 50);`
      ),
      { mode: 0o700 }
    );
    await assert.rejects(callCodexLuna(config, [], []), /notAllowed/);
    await writeFile(
      fake,
      script(
        `fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], '{"execute":true}');`
      ),
      { mode: 0o700 }
    );
    await assert.rejects(callCodexLuna(config, [], []), /invalidResponse/);
    await assert.rejects(
      callCodexLuna(
        config,
        [{ role: 'user', content: 'x'.repeat(180001) }],
        []
      ),
      /resultTooLarge/
    );
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(
      callCodexLuna(config, [], [], { signal: abort.signal }),
      /modelTimeout|modelUnavailable/
    );
    assert.deepEqual(
      (await readdir(tmpdir()))
        .filter((n) => n.startsWith('workpass-luna-'))
        .sort(),
      tempBefore
    );
  } finally {
    for (const [k, v] of Object.entries({
      HR_AGENT_PROVIDER: old.provider,
      HR_CODEX_COMMAND: old.command,
      HR_CODEX_COMMAND_ARGS: old.commandArgs,
      QA_PRIVATE_SENTINEL: old.sentinel,
    })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('clearing category selection has an explicit empty tagIds confirmation field', async () => {
  const proposal = await prepare('person.tags.save', {
    personId: person.id,
    tagIds: [],
    changeReason: 'QA explicit clear',
  });
  assert.ok(
    proposal.preview.fields.some((f) => f.name === 'tagIds' && f.value === '—')
  );
  const done = await confirmAgentAction(admin, proposal.id, 1, 'en');
  assert.equal(done.status, 'completed');
  const links = (await getWorkspace(admin)).personTags.filter(
    (p) => p.personId === person.id && p.active
  );
  assert.deepEqual(links, []);
});

function pagedPdf(
  count: number,
  text = 'QA extractable PDF source text '.repeat(4)
) {
  const stream = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: count }, (_, i) => `${i + 5} 0 R`).join(' ')}] /Count ${count} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ...Array.from(
      { length: count },
      () =>
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>'
    ),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [i, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
    .join(
      ''
    )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

test('PDF page boundary accepts 30, rejects 31 and textless sources without attachment rows', async () => {
  const { hrAgentAttachment } =
    await import('../src/config/db/hr-agent-schema');
  const chat = await conversation();
  await uploadAgentAttachment(
    admin,
    chat.id,
    new File([pagedPdf(30)], 'QA-30-pages.pdf', { type: 'application/pdf' })
  );
  const before = (await db().select().from(hrAgentAttachment)).length;
  await assert.rejects(
    uploadAgentAttachment(
      admin,
      chat.id,
      new File([pagedPdf(31)], 'QA-31-pages.pdf', { type: 'application/pdf' })
    ),
    /30 PDF pages/
  );
  await assert.rejects(
    uploadAgentAttachment(
      admin,
      chat.id,
      new File([pagedPdf(1, 'QA')], 'QA-no-text.pdf', {
        type: 'application/pdf',
      })
    ),
    /No extractable text/
  );
  assert.equal((await db().select().from(hrAgentAttachment)).length, before);
});

test('turn concurrency and interruption use server versions; model tool limit is bounded', async () => {
  const company = await createCompany('newmember', {
    name: 'QA Turn Concurrency',
  });
  const ctx = await getContext('newmember', company.id);
  await saveAgentConfiguration(ctx, {
    enabled: true,
    source: 'company',
    model: 'deepseek-flash',
    apiKey: 'fake-qa-only',
    version: 0,
  });
  const chat = await createConversation(ctx, 'QA concurrency');
  let release!: () => void, entered!: () => void;
  const ready = new Promise<void>((r) => {
    entered = r;
  });
  const paused = new Promise<void>((r) => {
    release = r;
  });
  const input = {
    conversationId: chat.id,
    version: 1,
    requestKey: 'qa-concurrent-turn',
    message: 'QA test',
  };
  const first = runAgentTurn(ctx, input, 'en', {
    complete: async () => {
      entered();
      await paused;
      return { role: 'assistant', content: 'QA completed' };
    },
  });
  await ready;
  try {
    await assert.rejects(runAgentTurn(ctx, input, 'en'), /busy/);
  } finally {
    release();
  }
  const result = await first;
  assert.equal(result.messages.length, 2);
  await assert.rejects(
    runAgentTurn(ctx, { ...input, requestKey: 'qa-new-key-stale' }, 'en'),
    /changed/
  );
  const { hrAgentConversation } =
    await import('../src/config/db/hr-agent-schema');
  await db()
    .update(hrAgentConversation)
    .set({ status: 'running', updatedAt: Date.now() - 300001 })
    .where(eq(hrAgentConversation.id, chat.id));
  assert.equal((await conversationView(ctx, chat.id)).status, 'interrupted');
  const recovered = await runAgentTurn(
    ctx,
    {
      ...input,
      version: result.version,
      requestKey: 'qa-recover-after-interruption',
    },
    'en',
    { complete: async () => ({ role: 'assistant', content: 'QA recovered' }) }
  );
  assert.equal(recovered.status, 'idle');
  const limitChat = await createConversation(ctx, 'QA tool limit');
  const limited = await runAgentTurn(
    ctx,
    { ...input, conversationId: limitChat.id, requestKey: 'qa-too-many-tools' },
    'en',
    {
      complete: async () => ({
        role: 'assistant',
        content: null,
        tool_calls: Array.from({ length: 13 }, (_, i) => ({
          id: String(i),
          type: 'function' as const,
          function: { name: 'query_records', arguments: '{"entity":"people"}' },
        })),
      }),
    }
  );
  assert.equal(limited.messages.at(-1)?.toolRuns?.length, 12);
  assert.equal(limited.status, 'idle');
  assert.equal(limited.proposals.length, 0);
});

test('actual API handlers use authenticated sessions for every role, reject CSRF, impersonation and foreign confirmations', async () => {
  const { createHmac } = await import('node:crypto');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/agent');
  const { Route: fileRoute } = await import('../src/routes/api/hr/agent-file');
  const handlers = (Route.options as any).server.handlers;
  const upload = (fileRoute.options as any).server.handlers.POST;
  const auth = await getAuth();
  const cookieName = (await auth.$context).authCookies.sessionToken.name;
  const cookies = new Map<string, string>();
  for (const ctx of [...contexts, peer, other]) {
    const token = 'qa-session-' + ctx.userId;
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: ctx.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', 'isolated-test-secret')
      .update(token)
      .digest('base64');
    cookies.set(
      ctx.userId,
      cookieName + '=' + encodeURIComponent(token + '.' + signature)
    );
  }
  const post = (
    ctx: typeof admin | null,
    body: unknown,
    extra: Record<string, string> = {}
  ) =>
    handlers.POST({
      request: new Request('http://localhost:3000/api/hr/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(ctx ? { cookie: cookies.get(ctx.userId)! } : {}),
          ...extra,
        },
        body: JSON.stringify(body),
      }),
    }) as Promise<Response>;
  const envelope = {
    companyId: a.id,
    mode: 'create',
    data: { title: 'QA API' },
  };
  assert.equal((await post(null, envelope)).status, 401);
  assert.equal(
    (await post(admin, envelope, { origin: 'https://qa-attacker.invalid' }))
      .status,
    403
  );
  assert.equal(
    (await post(admin, envelope, { 'sec-fetch-site': 'cross-site' })).status,
    403
  );
  assert.equal(
    (await post(admin, { ...envelope, userId: 'peer' })).status,
    400
  );
  assert.equal(
    (
      await post(admin, {
        ...envelope,
        mode: 'confirm',
        data: { id: 'x', version: 1, action: 'advance.create' },
      })
    ).status,
    400
  );
  for (const ctx of contexts) {
    const created = await post(ctx, envelope);
    assert.equal(created.status, 200, ctx.role);
    assert.equal(created.headers.get('cache-control'), 'private, no-store');
    const chat = (await created.json()).data;
    const read = await handlers.GET({
      request: new Request(
        `http://localhost:3000/api/hr/agent?companyId=${a.id}&conversationId=${chat.id}`,
        { headers: { cookie: cookies.get(ctx.userId)! } }
      ),
    });
    const body = await read.json();
    assert.equal(body.code, 0);
    assert.deepEqual(Object.keys(body.data.status).sort(), [
      'enabled',
      'ready',
    ]);
    assert.equal(body.data.conversation.id, chat.id);
  }
  const proposal = await prepare('advance.create', advanceData);
  const payload = {
    companyId: a.id,
    mode: 'confirm',
    data: { id: proposal.id, version: 1 },
  };
  assert.equal((await post(peer, payload)).status, 404);
  assert.equal(
    (await post(other, { ...payload, companyId: b.id })).status,
    404
  );
  assert.equal(
    (await post(admin, { ...payload, data: { id: proposal.id, version: 99 } }))
      .status,
    409
  );
  const before = (await db().select().from(hrAdvance)).length;
  const done = await post(admin, payload);
  assert.equal(done.status, 200);
  assert.equal((await done.json()).data.status, 'completed');
  assert.equal((await db().select().from(hrAdvance)).length, before + 1);
  assert.equal((await post(admin, payload)).status, 200);
  assert.equal((await db().select().from(hrAdvance)).length, before + 1);
  const chat = await conversation();
  const form = new FormData();
  form.set('companyId', a.id);
  form.set('conversationId', chat.id);
  form.set(
    'file',
    new File([qaPdf()], 'QA-API.pdf', { type: 'application/pdf' })
  );
  const sendFile = (ctx: typeof admin, body: FormData) =>
    upload({
      request: new Request('http://localhost:3000/api/hr/agent-file', {
        method: 'POST',
        headers: { cookie: cookies.get(ctx.userId)! },
        body,
      }),
    });
  // The upload route currently maps AgentError to its generic 400 response.
  assert.equal((await sendFile(peer, form)).status, 400);
  assert.equal((await sendFile(foreman, form)).status, 403);
  const uploaded = await sendFile(admin, form);
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.headers.get('cache-control'), 'private, no-store');
  form.append(
    'file',
    new File([qaPdf()], 'QA-extra.pdf', { type: 'application/pdf' })
  );
  assert.equal((await sendFile(admin, form)).status, 400);
});

test('same action and data repeated by a model produces one immutable card, while distinct data remains distinct', async () => {
  const chat = await conversation();
  let round = 0;
  const repeated = {
    action: 'advance.create',
    data: { ...advanceData, amountCents: 5000 },
  };
  const reordered = {
    data: {
      reason: advanceData.reason,
      occurredOn: advanceData.occurredOn,
      amountCents: 5000,
      personId: person.id,
    },
    action: 'advance.create',
  };
  const result = await runAgentTurn(
    admin,
    {
      conversationId: chat.id,
      version: 1,
      requestKey: 'qa-deduplicate-real-luna-finding',
      message: 'Prepare one QA advance',
    },
    'en',
    {
      complete: async () => {
        const calls =
          round++ === 0
            ? [repeated, reordered, repeated]
            : round === 2
              ? [
                  reordered,
                  {
                    action: 'advance.create',
                    data: { ...advanceData, amountCents: 5100 },
                  },
                ]
              : [];
        return {
          role: 'assistant',
          content: calls.length ? null : 'QA prepared',
          tool_calls: calls.map((args, i) => ({
            id: `${round}-${i}`,
            type: 'function' as const,
            function: {
              name: 'prepare_action',
              arguments: JSON.stringify(args),
            },
          })),
        };
      },
    }
  );
  assert.equal(result.proposals.length, 2);
  assert.equal(
    result.proposals.filter((p) =>
      p.preview.fields.some(
        (f) => f.name === 'amountCents' && f.value === 'S$50.00'
      )
    ).length,
    1
  );
});

test('onboarding Agent schema rejects aliases that the business service would silently drop and advertises retained fields', async () => {
  const { describeAgentAction } =
    await import('../src/server/hr/agent-catalog');
  const spec = describeAgentAction(admin, 'onboarding.save').schema as any;
  assert.ok(spec.properties.data.properties.person.properties.wpNumber);
  assert.ok(spec.properties.data.properties.application.properties.submittedOn);
  for (const application of [
    { employerName: 'QA', appliedOn: day },
    { employerName: 'QA', workPermitNumber: '099999999' },
  ]) {
    await assert.rejects(
      prepare('onboarding.save', {
        origin: 'ipa',
        data: { person: { fullName: 'QA alias' }, application },
      })
    );
  }
  const p = await prepare('onboarding.save', {
    origin: 'ipa',
    data: {
      person: { fullName: 'QA retained', wpNumber: '099999999' },
      application: { employerName: 'QA', submittedOn: day },
    },
  });
  assert.equal(
    p.preview.fields.find((f) => f.name === 'data.application.submittedOn')
      ?.value,
    day
  );
  assert.equal(
    p.preview.fields.find((f) => f.name === 'data.person.wpNumber')?.value,
    '099999999'
  );
  await cancelProposal(admin, p.id, 1);
});
