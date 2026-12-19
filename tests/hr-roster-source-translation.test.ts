import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';

import { hrSchedulePlan } from '../src/config/db/hr-roster-schema';
import { configuredText } from '../src/lib/hr-config-text';
import {
  addDay,
  command,
  create,
  day,
  db,
  detail,
  fixture,
  get,
  publish,
  readDay,
  team,
  withdraw,
} from './helpers/hr-roster-fixture';

test('team label translations are frozen per plan, preserved on withdraw, and copied from current team for new copy', async () => {
  const f = await fixture(),
    other = await fixture(),
    t = await team(f);
  const initial: any = await get(f.admin, { view: 'teams' }),
    row = initial.items.find((x: any) => x.id === t.id);
  const saved: any = await command(f.admin, 'team.save', {
    id: t.id,
    version: row.version,
    code: row.code,
    name: 'Original',
    nameTranslations: { en: 'Old team', zh: '旧团队' },
    status: 'active',
    idempotencyKey: randomUUID(),
  });
  const original = await create(f, { sourceKind: 'team', sourceId: t.id });
  const old = await detail(f.admin, original.id);
  assert.deepEqual(old.sourceLabelTranslations, {
    en: 'Old team',
    zh: '旧团队',
  });
  assert.equal(old.sourceLabel, 'Original');
  await publish(f.admin, original.id);
  const before = await readDay(f.employee, f.people[0]!.id);
  assert.deepEqual(before.scheduleSource.selected?.labelTranslations, {
    en: 'Old team',
    zh: '旧团队',
  });
  assert.equal(
    configuredText(
      before.scheduleSource.selected!.label,
      before.scheduleSource.selected!.labelTranslations,
      'zh'
    ),
    '旧团队'
  );
  const exact: any = await get(f.employee, {
    view: 'source',
    personId: f.people[0]!.id,
    businessDate: day,
    recordType: 'plan_item',
    id: before.scheduleSource.selected!.id,
  });
  assert.deepEqual(exact.source.labelTranslations, {
    en: 'Old team',
    zh: '旧团队',
  });
  await command(f.admin, 'team.save', {
    id: t.id,
    version: saved.version,
    code: row.code,
    name: 'Renamed',
    nameTranslations: { en: 'New team', zh: '新团队' },
    status: 'active',
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(
    (await detail(f.admin, original.id)).sourceLabelTranslations,
    { en: 'Old team', zh: '旧团队' }
  );
  const after = await readDay(f.employee, f.people[0]!.id);
  assert.deepEqual(after.scheduleSource.selected?.labelTranslations, {
    en: 'Old team',
    zh: '旧团队',
  });
  assert.equal(
    after.scheduleSource.semanticFingerprint,
    before.scheduleSource.semanticFingerprint
  );
  const copied: any = await command(f.admin, 'plan.copy', {
    name: 'Copy',
    sourceKind: 'team',
    sourceId: t.id,
    startOn: addDay(day),
    endOn: addDay(day),
    sourceStartOn: day,
    sourceEndOn: day,
    mode: 'day_pattern',
    missingSource: 'exclude',
    selection: { mode: 'explicit', personIds: [f.people[0]!.id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    reason: 'Copy after rename',
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual((await detail(f.admin, copied.id)).sourceLabelTranslations, {
    en: 'New team',
    zh: '新团队',
  });
  const withdrawal = await withdraw(f, original.id);
  assert.deepEqual(
    (await detail(f.admin, withdrawal.id)).sourceLabelTranslations,
    { en: 'Old team', zh: '旧团队' }
  );
  await assert.rejects(detail(other.admin, original.id));
  // A pre-migration plan has no translation snapshot and must not gain current team translations.
  await db()
    .update(hrSchedulePlan)
    .set({ sourceLabelTranslationsJson: null })
    .where(eq(hrSchedulePlan.id, original.id));
  const legacy = await detail(f.admin, original.id);
  assert.deepEqual(legacy.sourceLabelTranslations, {});
  assert.equal(
    configuredText(legacy.sourceLabel, legacy.sourceLabelTranslations, 'zh'),
    'Original'
  );
  const legacyDay = await readDay(f.employee, f.people[0]!.id);
  assert.deepEqual(legacyDay.scheduleSource.selected?.labelTranslations, {});
  const legacyWithdrawal = await withdraw(f, original.id);
  assert.deepEqual(
    (await detail(f.admin, legacyWithdrawal.id)).sourceLabelTranslations,
    {}
  );
});
