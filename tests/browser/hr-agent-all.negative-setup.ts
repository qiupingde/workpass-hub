import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';

const state = JSON.parse(await readFile('work/browser-all/state.json', 'utf8'));
const { db } = await import('../../src/core/db');
const { getContext, coreCommand } = await import('../../src/modules/hr/core');
const { operationsCommand } = await import('../../src/modules/hr/operations');
const { agentSnapshot, prepareAgentAction, actionLabel } =
  await import('../../src/server/hr/agent-tools');
const { createConversation } = await import('../../src/server/hr/agent-store');
const { hrAgentConversation, hrAgentProposal } =
  await import('../../src/config/db/hr-agent-schema');
const { hrCompany } = await import('../../src/config/db/hr-core-schema');
const admin = await getContext(state.actors[0].id, state.companyId);
const [company] = await db()
  .select()
  .from(hrCompany)
  .where(eq(hrCompany.id, state.companyId));
assert.equal(company.name, state.companyName);
const negatives: any[] = [];
async function fixture(
  role: string,
  kind: string,
  action: string,
  build: (person: any) => Promise<Record<string, unknown>>
) {
  const ctx = await getContext(
    state.actors.find((a: any) => a.role === role).id,
    state.companyId
  );
  const person = await coreCommand(admin, 'person.save', {
    fullName: `QA NEG ${kind} ${state.runId}`,
    personnelCode: `QA NEG ${kind}`,
  });
  const data = await build(person),
    title = `QA NEG ${kind} ${state.runId}`;
  const chat = await createConversation(ctx, title);
  const prepared = await prepareAgentAction(
    ctx,
    chat.id,
    await agentSnapshot(ctx),
    { action, data },
    'zh'
  );
  const p = prepared.proposal,
    time = p.createdAt;
  await db()
    .update(hrAgentConversation)
    .set({
      messagesJson: JSON.stringify([
        {
          id: randomUUID(),
          role: 'user',
          text: `[QA negative model fixture] ${kind}`,
          createdAt: time - 1,
        },
        {
          id: randomUUID(),
          role: 'assistant',
          text: '[QA negative model fixture] 请核对后确认。',
          createdAt: time + 1,
        },
      ]),
    })
    .where(
      and(
        eq(hrAgentConversation.id, chat.id),
        eq(hrAgentConversation.companyId, state.companyId)
      )
    );
  const entry = {
    role,
    kind,
    action,
    title,
    label: actionLabel('zh', action),
    conversationId: chat.id,
    proposalId: p.id,
    personId: person.id,
    data,
  };
  negatives.push(entry);
  return entry;
}
await fixture(
  'foreman',
  'foreman-approved-void',
  'time.void',
  async (person) => {
    const uid = state.actors.find((a: any) => a.role === 'foreman').id;
    const site = await coreCommand(admin, 'site.save', {
      name: 'QA NEG approved time',
      foremanUserId: uid,
    });
    await coreCommand(admin, 'assignment.save', {
      personId: person.id,
      siteId: site.id,
      foremanUserId: uid,
      startOn: '2026-10-01',
      endOn: '2026-10-31',
    });
    const t = await operationsCommand(admin, 'time.save', {
      personId: person.id,
      siteId: site.id,
      date: '2026-10-14',
      normalMinutes: 480,
      otMinutes: 0,
    });
    await operationsCommand(admin, 'time.submit', { id: t.id, version: 1 });
    await operationsCommand(admin, 'time.approve', { id: t.id, version: 2 });
    return { id: t.id, reason: 'QA NEG forbidden foreman void approved' };
  }
);
const expired = await fixture(
  'finance',
  'expired-card',
  'advance.create',
  async (person) => ({
    personId: person.id,
    amountCents: 100,
    occurredOn: '2026-10-14',
    reason: 'QA NEG must not write',
  })
);
await db()
  .update(hrAgentProposal)
  .set({ expiresAt: Date.now() - 1 })
  .where(
    and(
      eq(hrAgentProposal.id, expired.proposalId),
      eq(hrAgentProposal.companyId, state.companyId)
    )
  );
await fixture('caseworker', 'cancel-card', 'task.save', async (person) => ({
  personId: person.id,
  title: 'QA NEG cancelled task must not exist',
}));
const stale = await fixture(
  'hr',
  'stale-person',
  'person.save',
  async (person) => ({
    id: person.id,
    occupation: 'QA NEG SHOULD NOT WRITE',
    changeReason: 'QA NEG stale',
  })
);
await coreCommand(admin, 'person.save', {
  id: stale.personId,
  version: 1,
  occupation: 'QA NEG CONCURRENT CHANGE',
  changeReason: 'QA NEG version race fixture',
});
await fixture('hr', 'role-binding', 'person.save', async (person) => ({
  id: person.id,
  occupation: 'QA NEG revoked role must not write',
  changeReason: 'QA NEG role-binding',
}));
await fixture(
  'caseworker',
  'inactive-member',
  'person.save',
  async (person) => ({
    id: person.id,
    occupation: 'QA NEG inactive must not write',
    changeReason: 'QA NEG inactive',
  })
);
await writeFile(
  'work/browser-all/negatives.json',
  JSON.stringify(negatives, null, 2)
);
console.log(JSON.stringify(negatives));
