import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';

// The isolated fixture establishes and verifies DATABASE_URL before business imports.
const { fixture, db } = await import('./helpers/hr-roster-fixture');
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, process.env.DATABASE_URL);
const { atomic, AtomicGuardError } = await import('../src/core/db/atomic');
const { loadPersonalCalendar } =
  await import('../src/modules/hr/holiday-observances/calendar');
const { leaveManagementCommand: manage } =
  await import('../src/modules/hr/leave-management');
const { hrLeaveCalendar } =
  await import('../src/config/db/hr-leave-management-schema');
const { hrHolidayOccurrence: roots, hrPersonalCalendarDayRevision: days } =
  await import('../src/config/db/hr-holiday-observance-schema');
const { getHolidayObservances: get, holidayObservanceCommand: command } =
  await import('../src/modules/hr/holiday-observances');
const { preview: leavePreview } =
  await import('../src/modules/hr/leave-management');
const { leaveCommand } = await import('../src/modules/hr/leave');
const { prepareObservance } =
  await import('../src/modules/hr/holiday-observances/preview');
const { coreCommand, getContext } = await import('../src/modules/hr/core');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrPersonalHolidayObservance: observations } =
  await import('../src/config/db/hr-holiday-observance-schema');
const { leaveEntitlementCommand: entitlement } =
  await import('../src/modules/hr/leave-entitlements');
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function calendar(f: Fixture, holidays = ['2035-01-01']) {
  await manage(f.admin, 'calendar.save', {
    version: 0,
    definition: { timezone: 'Asia/Singapore', holidays, workingDates: [] },
    idempotencyKey: randomUUID(),
  });
  return (
    await db().select().from(roots).where(eq(roots.companyId, f.company.id))
  )[0];
}
async function draft(
  f: Fixture,
  occurrenceId: string,
  observedOn = '2035-01-02',
  replacement?: { id: string; version: number }
) {
  const input = {
    personId: f.people[0].id,
    occurrenceId,
    observedOn,
    ...(replacement
      ? { replacesId: replacement.id, replacesVersion: replacement.version }
      : {}),
  };
  const saved = (await command(f.admin, 'observance.save', {
    ...input,
    applicabilityBasis: 'Synthetic explicit configuration',
    managementReason: 'Synthetic private HR reason',
    employeeNote: 'Public observation note',
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  return { input, saved };
}
async function confirm(f: Fixture, d: Awaited<ReturnType<typeof draft>>) {
  const p = (await command(
    f.admin,
    'observance.preview',
    d.input
  )) as import('../src/config/hr/holiday-observances').HolidayObservancePreview;
  assert.equal(p.canConfirm, true, JSON.stringify(p.blockerCodes));
  const data = {
    id: d.saved.id,
    version: d.saved.version,
    fingerprint: p.sourceFingerprint,
    confirmation: true,
    reason: 'Synthetic explicit confirmation',
    idempotencyKey: randomUUID(),
  };
  const result = (await command(f.admin, 'observance.confirm', data)) as {
    id: string;
    version: number;
  };
  return { data, result };
}

test('HE01 legacy dates remain read-only and semantic identity survives occurrence materialization', async () => {
  const f = await fixture();
  await db()
    .insert(hrLeaveCalendar)
    .values({
      companyId: f.company.id,
      definitionJson: JSON.stringify({
        timezone: 'Asia/Singapore',
        holidays: ['2035-01-01'],
        workingDates: [],
      }),
      version: 1,
      updatedAt: Date.now(),
    });
  const before = await loadPersonalCalendar(f.admin, f.people[0].id, [
    '2035-01-01',
  ]);
  assert.equal(before.days[0].holiday, true);
  assert.equal(before.days[0].sources[0].occurrenceId, null);
  assert.equal(
    (await db().select().from(roots).where(eq(roots.companyId, f.company.id)))
      .length,
    0
  );
  await db().insert(roots).values({
    id: randomUUID(),
    companyId: f.company.id,
    originalOn: '2035-01-01',
    legacyAnchorOn: '2035-01-01',
    version: 1,
    status: 'active',
    firstCalendarVersion: 1,
    lastCalendarVersion: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const after = await loadPersonalCalendar(f.admin, f.people[0].id, [
    '2035-01-01',
  ]);
  assert.equal(after.semanticFingerprint, before.semanticFingerprint);
  assert.notEqual(
    after.confirmationFingerprint,
    before.confirmationFingerprint
  );
  await assert.rejects(() => atomic(() => before.guards()), AtomicGuardError);
});

test('HE02 missing personal day revision zero is guarded against a concurrent first change', async () => {
  const f = await fixture();
  const before = await loadPersonalCalendar(f.admin, f.people[0].id, [
    '2035-01-02',
  ]);
  assert.deepEqual(before.revisions, [{ date: '2035-01-02', version: 0 }]);
  await db().insert(days).values({
    companyId: f.company.id,
    personId: f.people[0].id,
    date: '2035-01-02',
    version: 1,
    updatedAt: Date.now(),
  });
  await assert.rejects(() => atomic(() => before.guards()), AtomicGuardError);
  const after = await loadPersonalCalendar(f.admin, f.people[0].id, [
    '2035-01-02',
  ]);
  assert.equal(after.semanticFingerprint, before.semanticFingerprint);
  assert.equal(after.hasPersonalHistory, true);
});

test('HE03 calendar removal and re-addition retain the original occurrence identity', async () => {
  const f = await fixture();
  const save = (version: number, holidays: string[]) =>
    manage(f.admin, 'calendar.save', {
      version,
      definition: { timezone: 'Asia/Singapore', holidays, workingDates: [] },
      idempotencyKey: randomUUID(),
    });
  await save(0, ['2035-01-01']);
  const first = (
    await db().select().from(roots).where(eq(roots.companyId, f.company.id))
  )[0];
  await save(1, []);
  await save(2, ['2035-01-01']);
  const last = (
    await db().select().from(roots).where(eq(roots.companyId, f.company.id))
  )[0];
  assert.equal(last.id, first.id);
  assert.equal(last.originalOn, first.originalOn);
  assert.equal(last.status, 'active');
  assert.equal(last.version, 3);
});

test('HE04 confirmation, replacement, cancellation and replay preserve independent authorized history', async () => {
  const f = await fixture(),
    occurrence = await calendar(f),
    d = await draft(f, occurrence.id);
  await assert.rejects(
    () => get(f.employee, { view: 'observance', id: d.saved.id }),
    /not found/
  );
  const c = await confirm(f, d);
  assert.deepEqual(
    await command(f.admin, 'observance.confirm', c.data),
    c.result
  );
  const current = (await get(f.employee, {
    view: 'days',
    from: '2035-01-01',
    to: '2035-01-02',
  })) as import('../src/config/hr/holiday-observances').PersonalCalendarDay[];
  assert.deepEqual(
    current.map((x) => x.holiday),
    [false, true]
  );
  const detail = (await get(f.employee, {
    view: 'observance',
    id: d.saved.id,
  })) as import('../src/config/hr/holiday-observances').HolidayObservanceDetail;
  assert.equal(detail.managementReason, null);
  assert.equal(detail.canConfirm, false);
  assert.equal(detail.confirmedBy, null);
  assert.equal(detail.employeeNote, 'Public observation note');
  const replaced = await draft(f, occurrence.id, '2035-02-02', c.result),
    next = await confirm(f, replaced);
  const history = (await get(f.employee, {
    view: 'observance',
    id: d.saved.id,
  })) as import('../src/config/hr/holiday-observances').HolidayObservanceDetail;
  assert.equal(history.status, 'superseded');
  assert.equal(history.observedOn, '2035-01-02');
  const cancellation = (await command(
    f.admin,
    'observance.cancelPreview',
    next.result
  )) as import('../src/config/hr/holiday-observances').HolidayObservancePreview;
  await command(f.admin, 'observance.cancel', {
    ...next.result,
    fingerprint: cancellation.sourceFingerprint,
    reason: 'Synthetic explicit return',
    idempotencyKey: randomUUID(),
  });
  const restored = await loadPersonalCalendar(f.employee, f.people[0].id, [
    '2035-01-01',
    '2035-02-02',
  ]);
  assert.deepEqual(
    restored.days.map((x) => x.holiday),
    [true, false]
  );
  assert.equal(restored.hasPersonalHistory, true);
  const byOriginalMonth = (await get(f.employee, {
    view: 'observances',
    scope: 'mine',
    from: '2035-01-01',
    to: '2035-01-31',
  })) as { total: number };
  assert.equal(byOriginalMonth.total, 2);
});

test('HE05 all managed leave requires the seen preview after personal changes, even after cancellation', async () => {
  const f = await fixture(),
    occurrence = await calendar(f);
  const policy = await manage(f.admin, 'policy.save', {
    definition: {
      code: 'HE',
      name: 'Synthetic leave',
      leaveType: 'other',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5, 6, 7],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: true,
      allowedUnits: ['day'],
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const flow = await manage(f.admin, 'workflow.save', {
    definition: {
      name: 'HR',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [{ name: 'HR', mode: 'any', approvers: { kind: 'hr' } }],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'workflow.publish', {
    id: flow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const input = {
    leaveType: 'other',
    startOn: '2035-01-01',
    endOn: '2035-01-02',
    policyId: policy.id,
  };
  const before = await leavePreview(f.employee, input);
  assert.equal(before.durationMinutes, 480);
  assert.equal(before.dayExplanations?.length, 2);
  const d = await draft(f, occurrence.id),
    c = await confirm(f, d);
  const after = await leavePreview(f.employee, input);
  assert.equal(after.durationMinutes, 480);
  assert.notEqual(after.previewFingerprint, before.previewFingerprint);
  await assert.rejects(
    () =>
      leaveCommand(f.employee, 'submit', {
        ...input,
        previewFingerprint: before.previewFingerprint,
        reason: 'Seen old preview',
        idempotencyKey: randomUUID(),
      }),
    /Personal calendar changed/
  );
  const cancel = (await command(
    f.admin,
    'observance.cancelPreview',
    c.result
  )) as import('../src/config/hr/holiday-observances').HolidayObservancePreview;
  await command(f.admin, 'observance.cancel', {
    ...c.result,
    fingerprint: cancel.sourceFingerprint,
    reason: 'Restore classification',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      leaveCommand(f.employee, 'submit', {
        ...input,
        reason: 'Legacy missing fingerprint',
        idempotencyKey: randomUUID(),
      }),
    /Personal calendar changed/
  );
  const seen = await leavePreview(f.employee, input);
  const payload = {
    ...input,
    previewFingerprint: seen.previewFingerprint,
    reason: 'Confirmed current preview',
    idempotencyKey: randomUUID(),
  };
  const submitted = await leaveCommand(f.employee, 'submit', payload);
  assert.deepEqual(
    await leaveCommand(f.employee, 'submit', payload),
    submitted
  );
});

test('HE06 competing confirmations cannot double select a personal holiday and stale preparation rolls back', async () => {
  const f = await fixture(),
    occurrence = await calendar(f),
    a = await draft(f, occurrence.id),
    b = await draft(f, occurrence.id, '2035-01-03');
  const pa = await prepareObservance(f.admin, a.input),
    pb = await prepareObservance(f.admin, b.input);
  const results = await Promise.allSettled(
    [a, b].map((d, i) =>
      command(f.admin, 'observance.confirm', {
        id: d.saved.id,
        version: 1,
        fingerprint: i
          ? pb.result.sourceFingerprint
          : pa.result.sourceFingerprint,
        confirmation: true,
        reason: 'Concurrent confirmation',
        idempotencyKey: randomUUID(),
      })
    )
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(observations)
        .where(eq(observations.companyId, f.company.id))
    ).filter((r: { status: string }) => r.status === 'confirmed').length,
    1
  );
  await assert.rejects(
    () => atomic(() => pa.personal.guards()),
    AtomicGuardError
  );
  await assert.rejects(
    () => atomic(() => pb.personal.guards()),
    AtomicGuardError
  );
});

test('HE07 tenant, person, manager and current receipt privileges are independently enforced', async () => {
  const f = await fixture(2),
    foreign = await fixture(),
    occurrence = await calendar(f),
    d = await draft(f, occurrence.id);
  await assert.rejects(
    () => command(f.employee, 'observance.confirm', { id: d.saved.id }),
    /Permission|permission/
  );
  await assert.rejects(
    () =>
      get(f.foreman, {
        view: 'days',
        personId: f.people[0].id,
        from: '2035-01-01',
        to: '2035-01-02',
      }),
    /not found/
  );
  await assert.rejects(
    () =>
      get(f.employee, {
        view: 'days',
        personId: f.people[1].id,
        from: '2035-01-01',
        to: '2035-01-02',
      }),
    /not found/
  );
  await assert.rejects(
    () => get(foreign.admin, { view: 'observance', id: d.saved.id }),
    /not found/
  );
  await coreCommand(f.admin, 'member.save', {
    email: `${f.foreman.userId}@roster-integration.example.test`,
    version: 1,
    role: 'hr',
  });
  const reviewer = await getContext(f.foreman.userId, f.company.id),
    requestKey = randomUUID();
  await command(reviewer, 'observance.save', {
    ...d.input,
    applicabilityBasis: 'Synthetic',
    managementReason: 'Private',
    employeeNote: '',
    idempotencyKey: requestKey,
  });
  await coreCommand(f.admin, 'member.save', {
    email: `${f.foreman.userId}@roster-integration.example.test`,
    version: 2,
    role: 'foreman',
  });
  await assert.rejects(
    () => get(reviewer, { view: 'receipt', requestKey }),
    /Membership changed/
  );
  const current = await getContext(f.foreman.userId, f.company.id);
  await assert.rejects(
    () => get(current, { view: 'receipt', requestKey }),
    /Permission|permission/
  );
});

test('HE08 impacts count all pages and final guards reject changed or newly added nonblocking drafts', async () => {
  const f = await fixture(),
    occurrence = await calendar(f),
    d = await draft(f, occurrence.id);
  const rows = Array.from({ length: 25 }, () => ({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.people[0].id,
    siteId: f.site.id,
    date: '2035-01-02',
    normalMinutes: 1,
    otMinutes: 0,
    status: 'draft',
    createdBy: f.admin.userId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }));
  // Explicit synthetic draft source fixture; the preview/guard commands are real.
  for (let i = 0; i < rows.length; i += 5)
    await db()
      .insert(hrTimesheet)
      .values(rows.slice(i, i + 5));
  const p = await prepareObservance(f.admin, d.input);
  assert.equal(p.result.canConfirm, true);
  assert.equal(
    p.result.impacts.find((i) => i.recordType === 'timesheet')?.count,
    25
  );
  assert.equal(p.result.records.length, 20);
  assert.equal(p.result.recordsTruncated, true);
  const page = (await get(f.admin, {
    view: 'impacts',
    mode: 'confirm',
    ...d.input,
    sourceFingerprint: p.result.sourceFingerprint,
    page: 2,
    pageSize: 20,
  })) as { total: number; items: unknown[] };
  assert.equal(page.total, 25);
  assert.equal(page.items.length, 5);
  await db()
    .update(hrTimesheet)
    .set({ version: 2 })
    .where(eq(hrTimesheet.id, rows[24].id));
  await assert.rejects(() => atomic(() => p.guards()), AtomicGuardError);
  await assert.rejects(
    () => p.impact.page({ page: 1, pageSize: 20 }),
    /Personal calendar changed/
  );
  await assert.rejects(
    () =>
      get(f.admin, {
        view: 'impacts',
        mode: 'confirm',
        ...d.input,
        sourceFingerprint: p.result.sourceFingerprint,
      }),
    /Personal calendar changed/
  );
  const next = await prepareObservance(f.admin, d.input);
  await db()
    .insert(hrTimesheet)
    .values({ ...rows[0], id: randomUUID() });
  await assert.rejects(() => atomic(() => next.guards()), AtomicGuardError);
  await assert.rejects(
    () => next.impact.page({ page: 1, pageSize: 20 }),
    /Personal calendar changed/
  );
  await db()
    .update(hrTimesheet)
    .set({ status: 'submitted', version: 3 })
    .where(eq(hrTimesheet.id, rows[0].id));
  const blocked = await prepareObservance(f.admin, d.input);
  assert.equal(blocked.result.canConfirm, false);
  assert.ok(blocked.result.blockerCodes.includes('holiday_time_adopted'));
});

async function phPolicy(
  f: Pick<Fixture, 'admin' | 'company'>,
  configure = true
) {
  const saved = await manage(f.admin, 'policy.save', {
    definition: {
      code: 'PH',
      name: 'Synthetic PH component',
      leaveType: 'other',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5, 6, 7],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: false,
      allowedUnits: ['day'],
      funding: {
        kind: 'entitlement_lots',
        unit: 'day',
        grantTicks: 0,
        grantStartOn: '2035-01-01',
        automaticExpiry: { kind: 'none' },
        carry: {
          enabled: false,
          ratioBasisPoints: 0,
          capTicks: null,
          validMonths: 1,
          maxGenerations: 0,
        },
        manualSourceKind: 'public_holiday',
        electionGroup: 'PH_COMPONENT',
        applicabilityNote: 'Synthetic explicitly configured component',
      },
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2035-01-01'],
      workingDates: [],
      ...(configure ? { observanceComponentKey: 'PH_COMPONENT' } : {}),
    },
    idempotencyKey: randomUUID(),
  });
  const occurrence = (
    await db().select().from(roots).where(eq(roots.companyId, f.company.id))
  )[0];
  return { id: saved.id, occurrence };
}
async function phGrant(f: Fixture, policyId: string, holidayOn: string) {
  const input = {
    personId: f.people[0].id,
    policyId,
    ticks: 2,
    validFrom: '2035-01-01',
    expiresOn: null,
    source: { kind: 'public_holiday', holidayOn },
    applicabilityBasis: 'Synthetic explicit qualification',
    reason: 'Synthetic grant',
  };
  const p = (await entitlement(
    f.admin,
    'grant.preview',
    input
  )) as import('../src/config/hr/leave-entitlements').EntitlementGrantPreview;
  return entitlement(f.admin, 'grant.confirm', {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  });
}
test('HE09 same-component PH lot and observance are mutually exclusive in both directions', async () => {
  const a = await fixture(),
    pa = await phPolicy(a);
  await phGrant(a, pa.id, '2035-01-01');
  const { hrHolidayComponentElection } =
    await import('../src/config/db/hr-holiday-observance-schema');
  await db()
    .delete(hrHolidayComponentElection)
    .where(eq(hrHolidayComponentElection.companyId, a.company.id));
  // Simulate a pre-C3E lot: the unchanged original date claim alone must protect it.
  const blocked = await prepareObservance(a.admin, {
    personId: a.people[0].id,
    occurrenceId: pa.occurrence.id,
    observedOn: '2035-01-02',
  });
  assert.ok(
    blocked.result.blockerCodes.includes('holiday_component_already_selected')
  );
  await assert.rejects(
    () =>
      manage(a.admin, 'calendar.save', {
        version: 1,
        definition: {
          timezone: 'Asia/Singapore',
          holidays: ['2035-01-01'],
          workingDates: [],
          observanceComponentKey: null,
        },
        idempotencyKey: randomUUID(),
      }),
    AtomicGuardError
  );
  const b = await fixture(),
    pb = await phPolicy(b);
  await confirm(b, await draft(b, pb.occurrence.id));
  await assert.rejects(
    () => phGrant(b, pb.id, '2035-01-02'),
    /component has already/
  );
  await assert.rejects(
    () => phGrant(b, pb.id, '2035-01-01'),
    /Select a public holiday/
  );
});

test('HE10 unconfigured relationship retains the original-date PH claim through move and return', async () => {
  const f = await fixture(),
    p = await phPolicy(f, false),
    c = await confirm(f, await draft(f, p.occurrence.id));
  await phGrant(f, p.id, '2035-01-02');
  const cancel = (await command(
    f.admin,
    'observance.cancelPreview',
    c.result
  )) as import('../src/config/hr/holiday-observances').HolidayObservancePreview;
  assert.equal(cancel.canConfirm, true);
  await command(f.admin, 'observance.cancel', {
    ...c.result,
    fingerprint: cancel.sourceFingerprint,
    reason: 'Synthetic return',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () => phGrant(f, p.id, '2035-01-01'),
    /already been granted/
  );
});

test('HE11 real overnight approved work uses the personal observed date and whole unchanged rich source', async () => {
  const { quantityFixture, richQuantityDay } =
    await import('./helpers/hr-work-quantities-fixture');
  const f = await quantityFixture();
  await manage(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2026-10-01'],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  const root = (
    await db().select().from(roots).where(eq(roots.companyId, f.company.id))
  )[0];
  const input = {
    personId: f.person.id,
    occurrenceId: root.id,
    observedOn: '2026-10-02',
  };
  const saved = (await command(f.admin, 'observance.save', {
    ...input,
    applicabilityBasis: 'Synthetic personal date',
    managementReason: 'Synthetic confirmation',
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  const before = (await command(
    f.admin,
    'observance.preview',
    input
  )) as import('../src/config/hr/holiday-observances').HolidayObservancePreview;
  await command(f.admin, 'observance.confirm', {
    ...saved,
    fingerprint: before.sourceFingerprint,
    confirmation: true,
    reason: 'Explicitly move only day classification',
    idempotencyKey: randomUUID(),
  });
  const rich = await richQuantityDay(f, '2026-10-01', { night: true });
  const { loadQuantitySources } =
    await import('../src/modules/hr/work-quantities/source-data');
  const source = await loadQuantitySources(f.admin, {
    personId: f.person.id,
    startOn: '2026-10-01',
    endOn: '2026-10-01',
  });
  assert.equal(source.sources.richDays[0].status, 'verified');
  assert.equal(source.sources.richDays[0].raw?.buckets.public_holiday, 360);
  assert.equal(source.sources.richDays[0].raw?.buckets.normal, 120);
  const { verifyPhWork } =
    await import('../src/modules/hr/leave-entitlements/sources');
  assert.equal(
    (await verifyPhWork(f.admin, f.person.id, '2026-10-02', rich.calculationId))
      .reference.verifiedRawPhMinutes,
    360
  );
  const cancel = (await command(f.admin, 'observance.cancelPreview', {
    ...saved,
    version: 2,
  })) as import('../src/config/hr/holiday-observances').HolidayObservancePreview;
  assert.equal(cancel.canConfirm, false);
  assert.ok(cancel.blockerCodes.includes('holiday_time_adopted'));
  await db()
    .update(hrTimesheet)
    .set({ normalMinutes: 1, version: sql`${hrTimesheet.version}+1` })
    .where(eq(hrTimesheet.id, rich.timesheetIds[0]));
  await assert.rejects(
    () => verifyPhWork(f.admin, f.person.id, '2026-10-02', rich.calculationId),
    /complete unchanged/
  );
});

test('HE12 source conflicts block confirmation while ordinary unassigned dates remain explicit', async () => {
  const f = await fixture(),
    root = await calendar(f, ['2035-01-01', '2035-01-03']);
  const same = await prepareObservance(f.admin, {
    personId: f.people[0].id,
    occurrenceId: root.id,
    observedOn: root.originalOn,
  });
  assert.equal(same.result.canConfirm, false);
  const otherDay =
    root.originalOn === '2035-01-01' ? '2035-01-03' : '2035-01-01';
  const conflict = await prepareObservance(f.admin, {
    personId: f.people[0].id,
    occurrenceId: root.id,
    observedOn: otherDay,
  });
  assert.equal(conflict.result.canConfirm, false);
  assert.ok(conflict.result.after.some((d) => d.holiday === null));
  const ordinary = await prepareObservance(f.admin, {
    personId: f.people[0].id,
    occurrenceId: root.id,
    observedOn: '2035-02-02',
  });
  assert.equal(ordinary.result.canConfirm, true);
  assert.equal(ordinary.result.targetSchedule.status, 'unassigned');
  await manage(f.admin, 'calendar.save', {
    version: 1,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2035-01-01', '2035-01-03'],
      workingDates: ['2035-02-02'],
    },
    idempotencyKey: randomUUID(),
  });
  const override = await prepareObservance(f.admin, {
    personId: f.people[0].id,
    occurrenceId: root.id,
    observedOn: '2035-02-02',
  });
  assert.equal(override.result.canConfirm, false);
});

test('HE13 database constraints reject malformed dates and nullable lifecycle bypasses', async () => {
  const f = await fixture(),
    root = await calendar(f),
    d = await draft(f, root.id);
  await assert.rejects(() =>
    db().insert(roots).values({
      id: randomUUID(),
      companyId: f.company.id,
      originalOn: '2099-99-99',
      legacyAnchorOn: '2099-99-99',
      status: 'active',
      firstCalendarVersion: 1,
      lastCalendarVersion: 1,
      createdAt: 1,
      updatedAt: 1,
    })
  );
  await assert.rejects(() =>
    db().insert(days).values({
      companyId: f.company.id,
      personId: f.people[0].id,
      date: '2099-99-99',
      version: 1,
      updatedAt: 1,
    })
  );
  await assert.rejects(() =>
    db()
      .update(observations)
      .set({ observedOn: '2099-99-99' })
      .where(eq(observations.id, d.saved.id))
  );
  const replacement = await draft(f, root.id, '2035-01-03');
  await assert.rejects(() =>
    db()
      .update(observations)
      .set({ replacesId: d.saved.id, replacesVersion: null })
      .where(eq(observations.id, replacement.saved.id))
  );
  await assert.rejects(() =>
    db()
      .update(observations)
      .set({
        status: 'cancelled',
        cancelledBy: f.admin.userId,
        cancelledAt: 1,
        cancellationReason: null,
      })
      .where(eq(observations.id, d.saved.id))
  );
  const unchanged = await get(f.admin, { view: 'observance', id: d.saved.id });
  assert.ok('status' in unchanged);
  assert.equal(unchanged.status, 'draft');
});

test('HE14 legacy calendar omission preserves component while explicit null is deliberate', async () => {
  const f = await fixture();
  await phPolicy(f);
  await manage(f.admin, 'calendar.save', {
    version: 1,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2035-01-01', '2035-01-01'],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  const preserved = (await get(f.admin, { view: 'configuration' })) as {
    componentRule: { key: string | null };
  };
  assert.equal(preserved.componentRule.key, 'PH_COMPONENT');
  assert.equal(
    (await db().select().from(roots).where(eq(roots.companyId, f.company.id)))
      .length,
    1
  );
  await manage(f.admin, 'calendar.save', {
    version: 2,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2035-01-01'],
      workingDates: [],
      observanceComponentKey: null,
    },
    idempotencyKey: randomUUID(),
  });
  const cleared = (await get(f.admin, { view: 'configuration' })) as {
    componentRule: { key: string | null };
  };
  assert.equal(cleared.componentRule.key, null);
});
