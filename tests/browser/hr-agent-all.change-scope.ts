import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';

const state = JSON.parse(await readFile('work/browser-all/state.json', 'utf8'));
const { db } = await import('../../src/core/db');
const { hrCompany, hrMembership } =
  await import('../../src/config/db/hr-core-schema');
const { getContext, coreCommand, createCompany } =
  await import('../../src/modules/hr/core');
const [company] = await db()
  .select()
  .from(hrCompany)
  .where(eq(hrCompany.id, state.companyId));
assert.equal(company.name, state.companyName);
const admin = await getContext(state.actors[0].id, state.companyId);
const mode = process.argv[2];
if (mode === 'newCompany') {
  assert.ok(!state.isolationCompanyId, 'Only create once');
  const c = await createCompany(state.actors[0].id, {
    name: 'QA BROWSER ISOLATION ' + state.runId,
  });
  state.isolationCompanyId = c.id;
  await writeFile('work/browser-all/state.json', JSON.stringify(state), {
    mode: 0o600,
  });
  console.log(JSON.stringify({ isolationCompanyId: c.id }));
} else {
  const targets =
    mode === 'demoteHR'
      ? [{ role: 'hr', nextRole: 'finance', active: true }]
      : mode === 'revokeC'
        ? [{ role: 'caseworker', nextRole: 'caseworker', active: false }]
        : mode === 'restore'
          ? [
              { role: 'hr', nextRole: 'hr', active: true },
              { role: 'caseworker', nextRole: 'caseworker', active: true },
            ]
          : null;
  assert.ok(targets, 'Unsupported fixture mutation');
  const results = [];
  for (const target of targets) {
    const actor = state.actors.find((a: any) => a.role === target.role);
    const [member] = await db()
      .select()
      .from(hrMembership)
      .where(
        and(
          eq(hrMembership.companyId, state.companyId),
          eq(hrMembership.userId, actor.id)
        )
      );
    await coreCommand(admin, 'member.save', {
      id: member.id,
      email: actor.email,
      role: target.nextRole,
      active: target.active,
      version: member.version,
      changeReason: 'QA permission boundary fixture',
    });
    results.push(target);
  }
  console.log(JSON.stringify(results));
}
