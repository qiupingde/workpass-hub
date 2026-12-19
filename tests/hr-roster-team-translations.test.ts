import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { configuredText } from '../src/lib/hr-config-text';
import { command, fixture, get } from './helpers/hr-roster-fixture';

const { getLeaveManagement } =
  await import('../src/modules/hr/leave-management');
test('tenant team translations round-trip, old client preserves and explicit empty clears', async () => {
  const a = await fixture(),
    b = await fixture();
  const base = {
    code: 'TEAMTRANSLATIONS',
    name: 'Original team',
    status: 'active',
    idempotencyKey: randomUUID(),
  };
  const created: any = await command(a.admin, 'team.save', {
    ...base,
    nameTranslations: { zh: ' 中文团队 ', en: 'English team' },
  });
  const list = async () => (await get(a.admin, { view: 'teams' })) as any;
  let team = (await list()).items.find((x: any) => x.id === created.id);
  assert.deepEqual(team.nameTranslations, {
    zh: '中文团队',
    en: 'English team',
  });
  assert.equal(
    configuredText(team.name, team.nameTranslations, 'zh'),
    '中文团队'
  );
  assert.equal(
    configuredText(team.name, team.nameTranslations, 'bn'),
    'Original team'
  );
  const calendar = (await getLeaveManagement(a.admin, {
    view: 'calendar',
    month: '2035-01',
  })) as any;
  assert.deepEqual(
    calendar.teams.find((x: any) => x.id === created.id).nameTranslations,
    team.nameTranslations
  );
  const other = (await getLeaveManagement(b.admin, {
    view: 'calendar',
    month: '2035-01',
  })) as any;
  assert.equal(
    other.teams.some((x: any) => x.id === created.id),
    false
  );
  const employee = (await getLeaveManagement(a.employee, {
    view: 'calendar',
    month: '2035-01',
  })) as any;
  assert.equal(employee.teams, undefined);
  await assert.rejects(
    command(b.admin, 'team.save', {
      ...base,
      id: created.id,
      version: created.version,
      nameTranslations: { zh: '越权' },
      idempotencyKey: randomUUID(),
    })
  );
  const changed: any = await command(a.admin, 'team.save', {
    ...base,
    id: created.id,
    version: created.version,
    name: 'Edited',
    idempotencyKey: randomUUID(),
  });
  team = (await list()).items.find((x: any) => x.id === created.id);
  assert.deepEqual(team.nameTranslations, {
    zh: '中文团队',
    en: 'English team',
  });
  await assert.rejects(
    command(a.admin, 'team.save', {
      ...base,
      id: created.id,
      version: changed.version,
      nameTranslations: { xx: 'No' },
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    command(a.admin, 'team.save', {
      ...base,
      id: created.id,
      version: changed.version,
      nameTranslations: { zh: ' '.repeat(3) },
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    command(a.admin, 'team.save', {
      ...base,
      id: created.id,
      version: changed.version,
      nameTranslations: { zh: 'x'.repeat(121) },
      idempotencyKey: randomUUID(),
    })
  );
  await command(a.admin, 'team.save', {
    ...base,
    id: created.id,
    version: changed.version,
    nameTranslations: {},
    idempotencyKey: randomUUID(),
  });
  team = (await list()).items.find((x: any) => x.id === created.id);
  assert.deepEqual(team.nameTranslations, {});
});

test('invalid saved translations fall back without crossing scope', async () => {
  const { readTeamTranslations, teamTranslationsSchema } =
    await import('../src/lib/hr-team-translations');
  assert.deepEqual(readTeamTranslations(null), {});
  assert.deepEqual(readTeamTranslations('{broken'), {});
  assert.deepEqual(readTeamTranslations('{"xx":"unexpected"}'), {});
  assert.equal(
    teamTranslationsSchema.safeParse({ zh: 'x'.repeat(121) }).success,
    false
  );
});
