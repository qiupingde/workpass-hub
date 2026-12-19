import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';

import { independentChecker } from '../helpers/hr-independent-checker';

const { envConfigs } = await import('../../src/config');
assert.ok(
  ['sqlite', 'turso'].includes(envConfigs.database_provider) &&
    envConfigs.database_url.startsWith('file:'),
  'QA run requires local SQLite'
);
const { db } = await import('../../src/core/db');
const { user, session } = await import('../../src/config/db/schema');
const coreTables = await import('../../src/config/db/hr-core-schema');
const opTables = await import('../../src/config/db/hr-operations-schema');
const { hrAgentConversation, hrAgentProposal } =
  await import('../../src/config/db/hr-agent-schema');
const { getAuth } = await import('../../src/core/auth');
const { createCompany, coreCommand, getContext, getWorkspace } =
  await import('../../src/modules/hr/core');
const { operationsCommand } = await import('../../src/modules/hr/operations');
const { agentSnapshot, prepareAgentAction, actionLabel } =
  await import('../../src/server/hr/agent-tools');
const { AGENT_ACTIONS, agentActions } =
  await import('../../src/server/hr/agent-catalog');
const { createConversation } = await import('../../src/server/hr/agent-store');
const runId = randomUUID().slice(0, 8),
  roles = ['admin', 'hr', 'caseworker', 'finance', 'foreman'] as const;
const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
  .name;
const actors: any[] = [];
for (const role of [...roles, 'newmember'] as const) {
  const id = `qa-browser-${runId}-${role}`,
    email = `${id}@example.test`,
    name = `QA BROWSER ${role} ${runId}`;
  await db().insert(user).values({ id, email, name });
  const token = randomUUID() + randomUUID();
  await db()
    .insert(session)
    .values({
      id: randomUUID(),
      token,
      userId: id,
      expiresAt: new Date(Date.now() + 86400000),
    });
  const signature = createHmac('sha256', envConfigs.auth_secret)
    .update(token)
    .digest('base64');
  actors.push({
    role,
    id,
    email,
    name,
    cookies: [
      {
        name: cookieName,
        value: encodeURIComponent(token + '.' + signature),
        url: 'http://localhost:3108',
      },
    ],
  });
}
const owner = actors[0];
const created = await createCompany(owner.id, {
  name: `QA BROWSER ALL ACTIONS · ${runId}`,
  uen: 'QA-NO-EXTERNAL-SUBMISSION',
});
const companyId = created.id;
const admin = await getContext(owner.id, companyId);
for (const actor of actors.filter(
  (a) => !['admin', 'newmember'].includes(a.role)
))
  await coreCommand(admin, 'member.save', {
    email: actor.email,
    role: actor.role,
  });
const foreman = actors.find((a) => a.role === 'foreman');
const cases: any[] = [],
  denials: any[] = [];
const day = '2026-10-14';
let seq = 0;
async function row(table: any, id: string) {
  return (
    await db()
      .select()
      .from(table)
      .where(and(eq(table.id, id), eq(table.companyId, companyId)))
  )[0];
}
// Legacy payroll approval is maker-checker, so fixture drafts come from a second admin.
const payrollMaker = await independentChecker(admin);
async function op(action: string, data: Record<string, unknown>) {
  return operationsCommand(
    action === 'payroll.create' ? payrollMaker : admin,
    action,
    {
      ...data,
      idempotencyKey: 'qa-browser-' + randomUUID(),
    }
  );
}
const typeFor: Record<string, string> = {
  'person.save': 'person',
  'application.save': 'application',
  'application.transition': 'application',
  'application.extendIpa': 'application',
  'task.save': 'task',
  'site.save': 'site',
  'assignment.save': 'assignment',
  'employment.save': 'employment',
  'record.save': 'record',
  'tag.save': 'tag',
  'person.tags.save': 'person',
  'member.save': 'member',
  'time.save': 'timesheet',
  'time.submit': 'timesheet',
  'time.approve': 'timesheet',
  'time.reject': 'timesheet',
  'time.void': 'timesheet',
  'advance.create': 'advance',
  'advance.save': 'advance',
  'advance.void': 'advance',
  'advance.disburse': 'payment',
  'advance.refund': 'payment',
  'payroll.create': 'payroll',
  'payroll.save': 'payroll',
  'payroll.allocate': 'allocation',
  'payroll.unallocate': 'allocation',
  'payroll.approve': 'payroll',
  'payroll.void': 'payroll',
  'payment.create': 'payment',
  'payment.reverse': 'payment',
  'onboarding.save': 'onboarding',
};
for (const actor of actors.filter((a) => a.role !== 'newmember')) {
  const ctx = await getContext(actor.id, companyId),
    chat = await createConversation(ctx, `QA BROWSER ${actor.role} ${runId}`);
  actor.conversationId = chat.id;
  const allowed = agentActions(ctx).map((a) => a.action);
  for (const action of Object.keys(AGENT_ACTIONS))
    if (!allowed.includes(action)) {
      await assert.rejects(
        prepareAgentAction(
          ctx,
          chat.id,
          await agentSnapshot(ctx),
          { action, data: {} },
          'zh'
        ),
        /not available/
      );
      denials.push({ role: actor.role, action, prepareRejected: true });
    }
  // Notifications have their own action/binding/send matrix in hr-notifications.test.ts.
  for (const action of allowed.filter(
    (action) => !action.startsWith('notification.')
  )) {
    const index = ++seq,
      key = `QA ${actor.role} ${action} ${runId}`,
      personName = `QA WORKER ${actor.role} ${action} ${runId}`;
    const person = await coreCommand(admin, 'person.save', {
      fullName: personName,
      personnelCode: `QA-BROWSER-${index}`,
      passportNumber: `QAB${runId}${index}`,
    });
    const personId = person.id;
    async function application() {
      return coreCommand(admin, 'application.save', {
        personId,
        employerName: `QA BROWSER ALL ACTIONS ${runId}`,
        reference: key,
        ipaExpiry: '2026-11-01',
      });
    }
    async function site() {
      const s = await coreCommand(admin, 'site.save', {
        name: key,
        foremanUserId: foreman.id,
      });
      await coreCommand(admin, 'assignment.save', {
        personId,
        siteId: s.id,
        foremanUserId: foreman.id,
        startOn: '2026-10-01',
        endOn: '2099-12-31',
      });
      return s;
    }
    async function advance(paid = false, approved = paid) {
      const a = await op('advance.create', {
        personId,
        amountCents: 50000,
        occurredOn: day,
        reason: key + ' FIXTURE ONLY',
      });
      if (approved)
        await operationsCommand(payrollMaker, 'advance.approve', {
          id: a.id,
          version: 1,
          reason: key + ' INDEPENDENT REVIEW',
          idempotencyKey: 'qa-browser-' + randomUUID(),
        });
      if (paid)
        await op('advance.disburse', {
          id: a.id,
          version: 2,
          occurredOn: day,
          method: 'other',
          reference: key + ' NO TRANSFER',
        });
      return row(opTables.hrAdvance, a.id);
    }
    const lines = [{ type: 'earning', label: key, amountCents: 100000 }];
    async function payroll(approved = false) {
      const p = await op('payroll.create', {
        personId,
        period: '2026-10',
        lines,
        notes: key + ' FIXTURE ONLY',
      });
      if (approved)
        await op('payroll.approve', {
          id: p.id,
          version: 1,
          ruleReviewNote: key + ' SYNTHETIC REVIEW',
        });
      return row(opTables.hrPayroll, p.id);
    }
    let data: Record<string, unknown> = {},
      hint = personName;
    if (action === 'person.save')
      data = { id: personId, occupation: key, changeReason: key };
    else if (action === 'application.save')
      data = { personId, employerName: key, reference: key };
    else if (action === 'application.transition') {
      const a = await application();
      data = { id: a.id, status: 'submitted', occurredOn: day };
    } else if (action === 'application.extendIpa') {
      const a = await application();
      await coreCommand(admin, 'application.transition', {
        id: a.id,
        version: 1,
        status: 'ipa_approved',
        occurredOn: day,
      });
      data = { id: a.id, ipaExpiry: '2026-12-01', reference: key, reason: key };
    } else if (action === 'task.save') {
      data = { personId, title: key, assigneeUserId: actor.id };
      hint = key;
    } else if (action === 'site.save') {
      data = {
        name: key,
        address: 'QA FICTIONAL SITE',
        foremanUserId: foreman.id,
      };
      hint = key;
    } else if (action === 'assignment.save') {
      const s = await coreCommand(admin, 'site.save', {
        name: key,
        foremanUserId: foreman.id,
      });
      data = {
        personId,
        siteId: s.id,
        foremanUserId: foreman.id,
        startOn: day,
        endOn: '2099-12-31',
        notes: key,
      };
    } else if (action === 'employment.save') {
      data = {
        personId,
        employerName: key,
        jobTitle: 'QA FIXTURE',
        startOn: day,
      };
    } else if (action === 'record.save') {
      data = { personId, kind: 'passport', title: key, reference: key };
      hint = key;
    } else if (action === 'tag.save') {
      data = {
        name: key,
        color: '#246254',
        description: 'QA synthetic category',
      };
      hint = key;
    } else if (action === 'person.tags.save') {
      const tag = await coreCommand(admin, 'tag.save', { name: key });
      data = { personId, tagIds: [tag.id], changeReason: key };
    } else if (action === 'member.save') {
      const member = actors.find((a) => a.role === 'newmember');
      data = { email: member.email, role: 'hr' };
      hint = member.name;
    } else if (action.startsWith('time.')) {
      const s = await site();
      const input = {
        personId,
        siteId: s.id,
        date: day,
        normalMinutes: 480,
        otMinutes: 0,
        remark: key,
      };
      if (action === 'time.save') data = input;
      else {
        const t = await op('time.save', input);
        if (['time.approve', 'time.reject'].includes(action))
          await op('time.submit', { id: t.id, version: 1 });
        data = {
          id: t.id,
          ...(action === 'time.reject' || action === 'time.void'
            ? { reason: key }
            : {}),
        };
      }
    } else if (action === 'advance.create')
      data = { personId, amountCents: 5000, occurredOn: day, reason: key };
    else if (action === 'advance.save') {
      const a = await advance();
      data = { id: a.id, amountCents: 60000, reason: key };
    } else if (action === 'advance.void') {
      const a = await advance();
      data = { id: a.id, reason: key };
    } else if (action === 'advance.disburse') {
      const a = await advance(false, true);
      data = {
        id: a.id,
        occurredOn: day,
        method: 'other',
        reference: key + ' NO TRANSFER',
      };
    } else if (action === 'advance.refund') {
      const a = await advance(true);
      data = {
        id: a.id,
        amountCents: 10000,
        occurredOn: day,
        method: 'other',
        reference: key + ' NO TRANSFER',
        reason: key,
      };
    } else if (action === 'payroll.create')
      data = { personId, period: '2026-10', lines, notes: key };
    else if (action === 'payroll.save') {
      const p = await payroll();
      data = {
        id: p.id,
        lines: [{ type: 'earning', label: key, amountCents: 120000 }],
        notes: key,
      };
    } else if (action === 'payroll.allocate') {
      const p = await payroll(),
        a = await advance(true);
      data = { payrollId: p.id, advanceId: a.id, amountCents: 20000 };
    } else if (action === 'payroll.unallocate') {
      const p = await payroll(),
        a = await advance(true);
      const alloc = await op('payroll.allocate', {
        payrollId: p.id,
        advanceId: a.id,
        amountCents: 20000,
        version: p.version,
        advanceVersion: a.version,
      });
      data = { id: alloc.id, reason: key };
    } else if (action === 'payroll.approve') {
      const p = await payroll();
      data = { id: p.id, ruleReviewNote: key + ' SYNTHETIC REVIEW' };
    } else if (action === 'payroll.void') {
      const p = await payroll(true);
      data = { id: p.id, reason: key };
    } else if (action === 'payment.create') {
      const p = await payroll(true);
      data = {
        payrollId: p.id,
        amountCents: 30000,
        paidOn: day,
        method: 'other',
        reference: key + ' NO TRANSFER',
      };
    } else if (action === 'payment.reverse') {
      const p = await payroll(true);
      const payment = await op('payment.create', {
        payrollId: p.id,
        version: p.version,
        amountCents: 30000,
        paidOn: day,
        method: 'other',
        reference: key + ' NO TRANSFER',
      });
      data = { id: payment.id, reason: key, occurredOn: day };
    } else if (action === 'onboarding.save') {
      data = {
        origin: 'passport',
        data: {
          person: {
            fullName: personName + ' DRAFT',
            passportNumber: `QAD${runId}${index}`,
          },
        },
      };
      hint = personName + ' DRAFT';
    } else throw Error('Missing browser fixture for ' + action);
    const prepared = await prepareAgentAction(
      ctx,
      chat.id,
      await agentSnapshot(ctx),
      { action, data },
      'zh'
    );
    cases.push({
      index,
      role: actor.role,
      action,
      label: actionLabel('zh', action),
      conversationId: chat.id,
      proposalId: prepared.proposal.id,
      preview: prepared.proposal.preview,
      data,
      type: typeFor[action],
      personId,
      personName,
      hint,
      key,
    });
  }
}
// Deterministic model fixture messages only. Preparation above used the real Agent validator.
for (const actor of actors.filter((a) => a.role !== 'newmember')) {
  const list = cases.filter((c) => c.role === actor.role),
    base = Date.now() - list.length * 1000 - 2000,
    messages = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i],
      time = base + i * 1000;
    await db()
      .update(hrAgentProposal)
      .set({ createdAt: time + 1 })
      .where(
        and(
          eq(hrAgentProposal.companyId, companyId),
          eq(hrAgentProposal.id, c.proposalId)
        )
      );
    messages.push(
      {
        id: randomUUID(),
        role: 'user',
        text: `[QA model fixture] ${c.key}`,
        createdAt: time,
      },
      {
        id: randomUUID(),
        role: 'assistant',
        text: `[QA model fixture] ${c.action}：请核对并点击确认执行。`,
        createdAt: time + 2,
      }
    );
  }
  await db()
    .update(hrAgentConversation)
    .set({ messagesJson: JSON.stringify(messages), updatedAt: Date.now() })
    .where(
      and(
        eq(hrAgentConversation.companyId, companyId),
        eq(hrAgentConversation.id, actor.conversationId)
      )
    );
}
const baseline = await agentSnapshot(admin);
await writeFile('work/browser-all/baseline.json', JSON.stringify(baseline));
const state = {
  runId,
  companyId,
  companyName: `QA BROWSER ALL ACTIONS · ${runId}`,
  actors,
  cases,
  denials,
};
await writeFile('work/browser-all/state.json', JSON.stringify(state), {
  mode: 0o600,
});
await writeFile(
  process.env.HR_BROWSER_PLAN || 'work/browser-all/plan.json',
  JSON.stringify(
    { ...state, actors: actors.map(({ cookies, ...actor }) => actor) },
    null,
    2
  )
);
console.log(
  JSON.stringify({
    runId,
    companyId,
    positiveCases: cases.length,
    deniedCases: denials.length,
    roles: actors
      .filter((a) => a.role !== 'newmember')
      .map((a) => ({
        role: a.role,
        count: cases.filter((c) => c.role === a.role).length,
      })),
  })
);
