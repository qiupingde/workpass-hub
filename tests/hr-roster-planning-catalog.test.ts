import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  PlanningPage,
  PlanningProfile,
  PlanningProfileDefinition,
  PlanningQualification,
  PlanningSkill,
} from '../src/config/hr/roster-planning';
import {
  coreCommand,
  db,
  fixture,
  getContext,
} from './helpers/hr-roster-fixture';

const { planningCatalogCommand: command, planningCatalogRead: read } =
  await import('../src/modules/hr/roster-planning/catalog');
const { hrPlanningQualification: qualifications, hrPlanningProfile: profiles } =
  await import('../src/config/db/hr-roster-planning-schema');
const { hrOperationReceipt: receipts } =
  await import('../src/config/db/hr-operations-schema');
const { hrAuditLog: audits, hrMembership: memberships } =
  await import('../src/config/db/hr-core-schema');
type Fixture = Awaited<ReturnType<typeof fixture>>;
const profile: PlanningProfileDefinition = {
  minRestMinutes: 600,
  maxConsecutiveDays: 6,
  maxNetMinutesPerDay: 600,
  maxNetMinutesPerWeek: 3000,
  maxNetMinutesPerMonth: null,
  weekStartsOn: 1,
  applicabilityNote: 'Explicit synthetic company choice; no legal default',
};
const skill = (f: Fixture, code = 'SKILL') =>
  command(f.admin, 'skill.save', {
    code,
    name: `Synthetic ${code}`,
    status: 'active',
    idempotencyKey: randomUUID(),
  });
const saveProfile = (f: Fixture, changes: Record<string, unknown> = {}) =>
  command(f.admin, 'profile.save', {
    name: 'Synthetic planning constraints',
    definition: profile,
    idempotencyKey: randomUUID(),
    ...changes,
  });
const profileDetail = async (f: Fixture, id: string) =>
  (await read(f.admin, 'profile', { id })) as PlanningProfile;

test('PC01 skills normalize stable codes; duplicate and stale edits leave no partial receipts', async () => {
  const f = await fixture(),
    data = {
      code: 'weld',
      name: 'Welder',
      status: 'active',
      idempotencyKey: randomUUID(),
    };
  const first = await command(f.admin, 'skill.save', data),
    again = await command(f.admin, 'skill.save', data);
  assert.equal(first.id, again.id);
  const list = (await read(
    f.admin,
    'skills',
    {}
  )) as PlanningPage<PlanningSkill>;
  assert.equal(list.total, 1);
  assert.equal(list.items[0].code, 'WELD');
  const duplicateKey = randomUUID();
  await assert.rejects(
    command(f.admin, 'skill.save', {
      ...data,
      code: 'WELD',
      idempotencyKey: duplicateKey,
    }),
    /already exists/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(receipts)
        .where(eq(receipts.requestKey, duplicateKey))
    ).length,
    0
  );
  const next = await command(f.admin, 'skill.save', {
    ...data,
    id: first.id,
    version: 1,
    name: 'Updated',
    idempotencyKey: randomUUID(),
  });
  assert.equal(next.version, 2);
  await assert.rejects(
    command(f.admin, 'skill.save', {
      ...data,
      id: first.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  await assert.rejects(
    command(f.admin, 'skill.save', {
      ...data,
      name: 'Changed request with old key',
    }),
    /different request/
  );
});
test('PC02 employee, foreman and finance cannot read or maintain qualification catalogs', async () => {
  const f = await fixture();
  for (const ctx of [f.employee, f.foreman, f.finance]) {
    for (const view of ['skills', 'qualifications', 'profiles'])
      await assert.rejects(
        read(ctx, view, {}),
        (error) => (error as { status?: number }).status === 403
      );
    await assert.rejects(
      command(ctx, 'skill.save', {
        code: 'X',
        name: 'Denied',
        status: 'active',
        idempotencyKey: randomUUID(),
      }),
      (error) => (error as { status?: number }).status === 403
    );
  }
});
test('PC03 qualification binds exact company/person/skill and cannot be rebound', async () => {
  const f = await fixture(2),
    other = await fixture(),
    s = await skill(f),
    foreign = await skill(other);
  const data = {
    personId: f.people[0].id,
    skillId: s.id,
    startOn: '2035-06-01',
    endOn: '2035-06-30',
    reason: 'Explicit qualification confirmation',
    idempotencyKey: randomUUID(),
  };
  const first = await command(f.admin, 'qualification.save', data);
  await assert.rejects(
    command(f.admin, 'qualification.save', {
      ...data,
      skillId: foreign.id,
      idempotencyKey: randomUUID(),
    }),
    /not found/
  );
  await assert.rejects(
    command(f.admin, 'qualification.save', {
      ...data,
      personId: other.people[0].id,
      idempotencyKey: randomUUID(),
    }),
    /not found/
  );
  await assert.rejects(
    command(f.admin, 'qualification.save', {
      ...data,
      id: first.id,
      version: 1,
      personId: f.people[1].id,
      idempotencyKey: randomUUID(),
    }),
    /rebound/
  );
  const result = (await read(f.admin, 'qualifications', {
    personId: f.people[0].id,
  })) as PlanningPage<PlanningQualification>;
  assert.equal(result.total, 1);
  assert.equal(result.items[0].reason, data.reason);
});
test('PC04 concurrent overlapping qualifications commit exactly one row, receipt and audit', async () => {
  const f = await fixture(),
    s = await skill(f);
  const inputs = [
    { startOn: '2035-06-01', endOn: '2035-06-20' },
    { startOn: '2035-06-20', endOn: null },
  ].map((dates) => ({
    ...dates,
    personId: f.people[0].id,
    skillId: s.id,
    reason: 'Synthetic overlap attempt',
    idempotencyKey: randomUUID(),
  }));
  const results = await Promise.allSettled(
    inputs.map((data) => command(f.admin, 'qualification.save', data))
  );
  assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
  assert.equal(results.filter((row) => row.status === 'rejected').length, 1);
  const [count] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(qualifications)
    .where(eq(qualifications.companyId, f.company.id));
  assert.equal(Number(count.n), 1);
  for (const table of [receipts, audits]) {
    const [row] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(table)
      .where(
        and(
          eq(table.companyId, f.company.id),
          eq(table.action, 'planning.qualification.save')
        )
      );
    assert.equal(Number(row.n), 1);
  }
});
test('PC05 adjacent qualification windows work; revocation preserves history and cannot silently reactivate', async () => {
  const f = await fixture(),
    s = await skill(f);
  const data = {
    personId: f.people[0].id,
    skillId: s.id,
    startOn: '2035-06-01',
    endOn: '2035-06-10',
    reason: 'Synthetic confirmed dates',
    idempotencyKey: randomUUID(),
  };
  const first = await command(f.admin, 'qualification.save', data);
  await command(f.admin, 'qualification.save', {
    ...data,
    startOn: '2035-06-11',
    endOn: '2035-06-30',
    idempotencyKey: randomUUID(),
  });
  const revoked = await command(f.admin, 'qualification.revoke', {
    id: first.id,
    version: 1,
    reason: 'Synthetic correction',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(f.admin, 'qualification.save', {
      ...data,
      id: first.id,
      version: revoked.version,
      idempotencyKey: randomUUID(),
    }),
    /active/
  );
  await command(f.admin, 'qualification.save', {
    ...data,
    idempotencyKey: randomUUID(),
  });
  const all = (await read(
    f.admin,
    'qualifications',
    {}
  )) as PlanningPage<PlanningQualification>;
  assert.equal(all.total, 3);
  assert.equal(all.items.filter((row) => row.status === 'revoked').length, 1);
  const active = (await read(f.admin, 'qualifications', {
    status: 'active',
  })) as PlanningPage<PlanningQualification>;
  assert.equal(active.total, 2);
});
test('PC06 inactive skill blocks qualification changes while reasoned revocation remains possible', async () => {
  const f = await fixture(),
    s = await skill(f);
  const data = {
    personId: f.people[0].id,
    skillId: s.id,
    startOn: '2035-06-01',
    endOn: null,
    reason: 'Synthetic confirmed dates',
    idempotencyKey: randomUUID(),
  };
  const q = await command(f.admin, 'qualification.save', data);
  await command(f.admin, 'skill.save', {
    id: s.id,
    version: 1,
    code: 'SKILL',
    name: 'Inactive skill',
    status: 'inactive',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(f.admin, 'qualification.save', {
      ...data,
      id: q.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /active/
  );
  const list = (await read(
    f.admin,
    'qualifications',
    {}
  )) as PlanningPage<PlanningQualification>;
  assert.equal(list.items[0].canEdit, false);
  assert.equal(list.items[0].canRevoke, true);
  await command(f.admin, 'qualification.revoke', {
    id: q.id,
    version: 1,
    reason: 'No longer qualifies',
    idempotencyKey: randomUUID(),
  });
});
test('PC07 profile publication requires explicit applicability; copying published input preserves old rules', async () => {
  const f = await fixture(),
    draft = await saveProfile(f, {
      definition: { ...profile, applicabilityNote: '' },
    });
  await assert.rejects(
    command(f.admin, 'profile.publish', {
      ...draft,
      expectedLatestPublishedId: null,
      idempotencyKey: randomUUID(),
    }),
    /applicability/
  );
  const saved = await saveProfile(f, { id: draft.id, version: 1 });
  const published = await command(f.admin, 'profile.publish', {
    ...saved,
    expectedLatestPublishedId: null,
    idempotencyKey: randomUUID(),
  });
  const copied = await saveProfile(f, {
    ...published,
    definition: { ...profile, minRestMinutes: 660 },
  });
  assert.notEqual(copied.id, published.id);
  assert.equal(copied.version, 1);
  const original = await profileDetail(f, published.id),
    revision = await profileDetail(f, copied.id);
  assert.equal(original.definition.minRestMinutes, 600);
  assert.equal(original.status, 'published');
  assert.equal(revision.revision, 2);
  assert.equal(revision.definition.minRestMinutes, 660);
  assert.equal(revision.status, 'draft');
  assert.equal(revision.latestPublishedId, original.id);
});
test('PC08 profile latest-publication CAS prevents stale publication and non-monotonic revision', async () => {
  const f = await fixture(),
    first = await saveProfile(f);
  const p1 = await command(f.admin, 'profile.publish', {
    ...first,
    expectedLatestPublishedId: null,
    idempotencyKey: randomUUID(),
  });
  const draft2 = await saveProfile(f, { ...p1 }),
    draft3 = await saveProfile(f, { ...p1 });
  await command(f.admin, 'profile.publish', {
    ...draft3,
    expectedLatestPublishedId: p1.id,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(f.admin, 'profile.publish', {
      ...draft2,
      expectedLatestPublishedId: p1.id,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  await assert.rejects(
    command(f.admin, 'profile.publish', {
      ...draft2,
      expectedLatestPublishedId: draft3.id,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  assert.equal((await profileDetail(f, draft2.id)).status, 'draft');
});
test('PC09 concurrent profile edits use version CAS and do not change another company', async () => {
  const f = await fixture(),
    other = await fixture(),
    draft = await saveProfile(f);
  const edits = await Promise.allSettled(
    ['One', 'Two'].map((name) => saveProfile(f, { ...draft, name }))
  );
  assert.equal(edits.filter((row) => row.status === 'fulfilled').length, 1);
  assert.equal(edits.filter((row) => row.status === 'rejected').length, 1);
  await assert.rejects(
    command(other.admin, 'profile.save', {
      ...draft,
      name: 'Cross-company',
      definition: profile,
      idempotencyKey: randomUUID(),
    }),
    /not found/
  );
  await assert.rejects(
    read(other.admin, 'profile', { id: draft.id }),
    /not found/
  );
  assert.equal((await profileDetail(f, draft.id)).version, 2);
});
test('PC10 actual 21-row pagination and literal search do not truncate or expand wildcard input', async () => {
  const f = await fixture();
  for (let i = 0; i < 21; i++)
    await command(f.admin, 'skill.save', {
      code: `S${String(i).padStart(2, '0')}`,
      name: i === 20 ? '100%_specific' : 'Ordinary skill',
      status: 'active',
      idempotencyKey: randomUUID(),
    });
  const first = (await read(f.admin, 'skills', {
      page: 1,
      pageSize: 20,
    })) as PlanningPage<PlanningSkill>,
    second = (await read(f.admin, 'skills', {
      page: 2,
      pageSize: 20,
    })) as PlanningPage<PlanningSkill>;
  assert.equal(first.total, 21);
  assert.equal(first.items.length, 20);
  assert.equal(second.items.length, 1);
  assert.equal(second.items[0].code, 'S20');
  const literal = (await read(f.admin, 'skills', {
    search: '%_',
  })) as PlanningPage<PlanningSkill>;
  assert.equal(literal.total, 1);
  await assert.rejects(read(f.admin, 'skills', { pageSize: 51 }));
  await assert.rejects(read(f.admin, 'skills', { search: '字'.repeat(54) }));
});
test('PC11 revoked current membership denies stale context reads and original receipt replay', async () => {
  const f = await fixture();
  const email = `${f.foreman.userId}@roster-integration.example.test`;
  const member = async () =>
    (
      await db()
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.companyId, f.company.id),
            eq(memberships.userId, f.foreman.userId)
          )
        )
    )[0];
  await coreCommand(f.admin, 'member.save', {
    email,
    role: 'hr',
    active: true,
    version: (await member()).version,
  });
  const hr = await getContext(f.foreman.userId, f.company.id),
    data = {
      code: 'PRIVATE',
      name: 'Synthetic private skill',
      status: 'active',
      idempotencyKey: randomUUID(),
    };
  await command(hr, 'skill.save', data);
  await coreCommand(f.admin, 'member.save', {
    email,
    role: 'hr',
    active: false,
    version: (await member()).version,
  });
  await assert.rejects(read(hr, 'skills', {}));
  await assert.rejects(command(hr, 'skill.save', data));
  assert.equal(
    (
      await db()
        .select()
        .from(receipts)
        .where(eq(receipts.requestKey, data.idempotencyKey))
    ).length,
    1
  );
});
test('PC12 malformed profile and qualification fields cannot create persistent catalog artifacts', async () => {
  const f = await fixture(),
    s = await skill(f);
  for (const definition of [
    { ...profile, minRestMinutes: -1 },
    { ...profile, maxConsecutiveDays: 0 },
    { ...profile, weekStartsOn: 7 },
    { ...profile, maxNetMinutesPerDay: 1441 },
    { ...profile, maxNetMinutesPerWeek: 1.5 },
  ])
    await assert.rejects(saveProfile(f, { definition }));
  await assert.rejects(
    command(f.admin, 'qualification.save', {
      personId: f.people[0].id,
      skillId: s.id,
      startOn: '2035-06-20',
      endOn: '2035-06-01',
      reason: 'Invalid range',
      idempotencyKey: randomUUID(),
    }),
    /date/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(profiles)
        .where(eq(profiles.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(qualifications)
        .where(eq(qualifications.companyId, f.company.id))
    ).length,
    0
  );
});
