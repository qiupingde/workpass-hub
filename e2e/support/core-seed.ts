// Seeds personnel prerequisites for the core specs (applications, documents)
// straight through the server command layer. Person onboarding itself is
// covered through the UI by people.spec.ts.
//
//   tsx e2e/support/with-e2e-env.ts node --import tsx e2e/support/core-seed.ts '<json>'
//   json: { companyId, adminUserId, people?: [{ fullName, passportNumber, ... }],
//           members?: [{ email, role }],
//           applications?: [{ person: <index into people>, reference }] }
// Prints { people: [{ id, fullName }] } on stdout.
import assert from 'node:assert/strict';

const { envConfigs } = await import('../../src/config');
assert.ok(
  envConfigs.database_url.startsWith('file:work/e2e/'),
  'Refusing to seed anything except the isolated e2e database'
);
const { coreCommand, getContext } = await import('../../src/modules/hr/core');

const input = JSON.parse(process.argv[2] || '{}') as {
  companyId: string;
  adminUserId: string;
  people?: Record<string, unknown>[];
  members?: { email: string; role: string }[];
  applications?: { person: number; reference: string }[];
};
const ctx = await getContext(input.adminUserId, input.companyId);
const people: { id: string; fullName: string }[] = [];
for (const p of input.people ?? []) {
  const saved = (await coreCommand(ctx, 'person.save', {
    origin: 'manual',
    status: 'prospect',
    ...p,
  })) as { id: string; fullName: string };
  people.push({ id: saved.id, fullName: saved.fullName });
}
for (const m of input.members ?? [])
  await coreCommand(ctx, 'member.save', { email: m.email, role: m.role });
const applications: { id: string; personId: string; reference: string }[] = [];
for (const a of input.applications ?? []) {
  const saved = (await coreCommand(ctx, 'application.save', {
    personId: people[a.person].id,
    type: 'new',
    status: 'draft',
    employerName: 'E2E Employer Pte Ltd',
    reference: a.reference,
  })) as { id: string };
  applications.push({
    id: saved.id,
    personId: people[a.person].id,
    reference: a.reference,
  });
}
console.log('@@' + JSON.stringify({ people, applications }));
process.exit(0);
