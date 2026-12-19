import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const state = JSON.parse(await readFile('work/browser-all/state.json', 'utf8'));
const { getContext, coreCommand } = await import('../../src/modules/hr/core');
const { db } = await import('../../src/core/db');
const { hrCompany } = await import('../../src/config/db/hr-core-schema');
const { eq } = await import('drizzle-orm');
const [company] = await db()
  .select()
  .from(hrCompany)
  .where(eq(hrCompany.id, state.companyId));
assert.equal(company.name, state.companyName);
assert.ok(company.name.startsWith('QA BROWSER ALL ACTIONS'));
const admin = await getContext(state.actors[0].id, state.companyId);
const foreman = state.actors.find((a: any) => a.role === 'foreman');
const suffix = Date.now().toString(36);
const person = await coreCommand(admin, 'person.save', {
  fullName: `QA MANUAL TIME ${state.runId} ${suffix}`,
});
const sites = [];
for (const n of ['A', 'B']) {
  const site = await coreCommand(admin, 'site.save', {
    name: `QA MANUAL SITE ${n} ${state.runId} ${suffix}`,
    foremanUserId: foreman.id,
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: foreman.id,
    startOn: '2026-10-01',
    endOn: '2026-10-31',
  });
  sites.push(site);
}
await writeFile(
  'work/browser-all/manual-time.json',
  JSON.stringify({ person, sites }, null, 2)
);
console.log(JSON.stringify({ person: person.fullName, sites: sites.length }));
