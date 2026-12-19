import { randomUUID } from 'node:crypto';

import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantityMutationResult,
  WorkQuantityPreview,
} from '../../src/config/hr/work-quantities';

/** Call after the test has selected its isolated database environment. */
export async function quantityFixture(
  personFields: Record<string, unknown> = {}
) {
  const { db } = await import('../../src/core/db'),
    { user } = await import('../../src/config/db/schema'),
    { coreCommand, createCompany, getContext } =
      await import('../../src/modules/hr/core'),
    { operationsCommand } = await import('../../src/modules/hr/operations'),
    { workQuantityCommand: command, getWorkQuantities: get } =
      await import('../../src/modules/hr/work-quantities');
  const ids = Object.fromEntries(
    ['admin', 'hr', 'worker', 'foreman', 'finance', 'other'].map((k) => [
      k,
      randomUUID(),
    ])
  );
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic quantity user',
        email: `${id}@quantity-test.example`,
      });
  const company = await createCompany(ids.admin!, {
      name: 'Synthetic quantity fixture',
    }),
    admin = await getContext(ids.admin!, company.id),
    person = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic worker',
      status: 'active',
      ...personFields,
    }),
    other = await coreCommand(admin, 'person.save', {
      fullName: 'Other worker',
      status: 'active',
    }),
    site = await coreCommand(admin, 'site.save', { name: 'Quantity site A' }),
    siteB = await coreCommand(admin, 'site.save', { name: 'Quantity site B' });
  for (const [name, role, personId] of [
    ['hr', 'hr', null],
    ['worker', 'employee', person.id],
    ['foreman', 'foreman', null],
    ['finance', 'finance', null],
    ['other', 'employee', other.id],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[name]}@quantity-test.example`,
      role,
      personId,
    });
  const contexts = Object.fromEntries(
      await Promise.all(
        Object.keys(ids).map(async (k) => [
          k,
          await getContext(ids[k]!, company.id),
        ])
      )
    ),
    assignment = await coreCommand(admin, 'assignment.save', {
      personId: person.id,
      siteId: site.id,
      startOn: '2020-01-01',
      endOn: '2099-12-31',
      foremanUserId: ids.foreman,
    }),
    assignmentB = await coreCommand(admin, 'assignment.save', {
      personId: person.id,
      siteId: siteB.id,
      startOn: '2020-01-01',
      endOn: '2099-12-31',
      foremanUserId: ids.foreman,
    });
  async function time(
    date = '2030-03-01',
    values: Record<string, unknown> = {}
  ) {
    const saved = await operationsCommand(admin, 'time.save', {
      personId: person.id,
      siteId: site.id,
      date,
      normalMinutes: 60,
      otMinutes: 0,
      breakMinutes: 0,
      startTime: '09:00',
      endTime: '10:00',
      idempotencyKey: randomUUID(),
      ...values,
    });
    await operationsCommand(admin, 'time.submit', {
      id: saved.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    await operationsCommand(admin, 'time.approve', {
      id: saved.id,
      version: 2,
      idempotencyKey: randomUUID(),
    });
    return saved;
  }
  async function publish(
    def:
      | WorkQuantityAllowanceDefinition
      | WorkQuantityAdjustmentDefinition = allowanceDefinition(),
    prior?: WorkQuantityMutationResult
  ) {
    const kind = 'basis' in def ? 'adjustmentPolicy' : 'allowancePolicy',
      saved = (await command(admin, `${kind}.save`, {
        ...prior,
        definition: def,
        idempotencyKey: randomUUID(),
      })) as WorkQuantityMutationResult;
    return command(admin, `${kind}.publish`, {
      ...saved,
      expectedLatestPublishedId: prior?.id ?? null,
      idempotencyKey: randomUUID(),
    }) as Promise<WorkQuantityMutationResult>;
  }
  const preview = (startOn = '2030-03-01', endOn = startOn) =>
    command(admin, 'preview', {
      personId: person.id,
      startOn,
      endOn,
    }) as Promise<WorkQuantityPreview>;
  async function draft(p?: WorkQuantityPreview) {
    p ??= await preview();
    return command(admin, 'statement.create', {
      personId: person.id,
      ...p.period,
      expectedFingerprint: p.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }) as Promise<WorkQuantityMutationResult>;
  }
  const confirm = (row: WorkQuantityMutationResult) =>
    command(admin, 'statement.confirm', {
      ...row,
      reason: 'Synthetic explicit confirmation',
      idempotencyKey: randomUUID(),
    }) as Promise<WorkQuantityMutationResult>;
  return {
    db,
    company,
    admin,
    contexts,
    ids,
    person,
    other,
    site,
    siteB,
    assignment,
    assignmentB,
    coreCommand,
    operationsCommand,
    command,
    get,
    time,
    publish,
    preview,
    draft,
    confirm,
  };
}
export function allowanceDefinition(
  date = '2030-03-01'
): WorkQuantityAllowanceDefinition {
  return {
    code: 'HOURS',
    name: 'Explicit test hours',
    effectiveFrom: date,
    effectiveUntil: null,
    applicabilityNote: 'Synthetic example; no statutory assertion',
    measurement: 'canonical_work',
    unit: 'hour',
    occurrence: 'calendar_date',
    perSite: false,
    minimumMinutes: 1,
    dayMode: 'whole',
    dailyMinutes: 480,
    fixedPeriod: 'calendar_month',
    proration: 'calendar_days',
    maximumQuantity: null,
    stackingGroup: 'hours',
    allowStacking: false,
    rate: {
      currency: 'SGD',
      minorUnits: 100,
      per: { numerator: 1, denominator: 1 },
    },
    examples: [
      {
        name: 'Explicit one hour',
        sources: {
          period: { startOn: date, endOn: date },
          days: [
            {
              date,
              normalMinutes: 60,
              overtimeMinutes: 0,
              timesheetIds: ['sample'],
              sites: [
                {
                  siteId: 'site',
                  normalMinutes: 60,
                  overtimeMinutes: 0,
                  timesheetIds: ['sample'],
                },
              ],
            },
          ],
          richDays: [],
          sessions: [],
          reasonCodes: [],
        },
        expectedQuantity: { numerator: 1, denominator: 1 },
      },
    ],
  };
}
export function adjustmentDefinition(
  date = '2030-03-01'
): WorkQuantityAdjustmentDefinition {
  return {
    code: 'LATE',
    name: 'Explicit late segment',
    effectiveFrom: date,
    effectiveUntil: null,
    applicabilityNote: 'Synthetic formula only',
    basis: 'counted',
    steps: [
      {
        id: 'late',
        kind: 'segment',
        sourceMetric: 'late_arrival',
        thresholdMinutes: 0,
        excludeThreshold: true,
        segmentMinutes: 15,
        segmentMode: 'started',
        deductMinutesPerSegment: 15,
        maximumDeductionMinutes: null,
        targetOrder: ['late_ot', 'normal'],
      },
    ],
    examples: [
      {
        name: 'Ten late minutes consume fifteen',
        input: {
          buckets: {
            normal: 480,
            early_ot: 0,
            late_ot: 30,
            rest_day: 0,
            public_holiday: 0,
          },
          lateArrivalMinutes: 10,
          earlyDepartureMinutes: 0,
        },
        expectedRemaining: {
          normal: 480,
          early_ot: 0,
          late_ot: 15,
          rest_day: 0,
          public_holiday: 0,
        },
        expectedDeductedMinutes: 15,
        expectedUnappliedMinutes: 0,
      },
    ],
  };
}
export async function richQuantityDay(
  f: Awaited<ReturnType<typeof quantityFixture>>,
  day: string,
  options: {
    start?: string;
    end?: string;
    night?: boolean;
    actualEndOn?: string;
  } = {}
) {
  const { attendanceCommand } = await import('../../src/modules/hr/attendance'),
    { daySource } = await import('../../src/modules/hr/attendance/reads'),
    { scheduleCommand } = await import('../../src/modules/hr/scheduling');
  const round = {
      minimumMinutes: 0,
      roundingMinutes: 1,
      rounding: 'floor' as const,
    },
    def = {
      code: `R${randomUUID().slice(0, 8)}`,
      name: 'Synthetic frozen schedule',
      enabled: true,
      validFrom: day,
      validUntil: day,
      days: Array.from({ length: 7 }, (_, weekday) => ({
        weekday: weekday + 1,
        dayType: 'work',
        startMinute: options.night ? 1320 : 540,
        endMinute: options.night ? 1800 : 1080,
        breaks: options.night ? [] : [{ startMinute: 720, endMinute: 780 }],
      })),
      earlyOvertime: round,
      lateOvertime: round,
      restDay: round,
      publicHoliday: round,
      lateGraceMinutes: 0,
      earlyLeaveGraceMinutes: 0,
      graceMode: 'anomaly_only',
      maxWorkMinutes: null,
    };
  const shift: any = await scheduleCommand(f.admin, 'shift.save', {
    definition: def,
    idempotencyKey: randomUUID(),
  });
  await scheduleCommand(f.admin, 'shift.publish', {
    ...shift,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await scheduleCommand(f.admin, 'assignment.save', {
    personId: f.person.id,
    shiftId: shift.id,
    startOn: day,
    endOn: day,
    idempotencyKey: randomUUID(),
  });
  const next = new Date(Date.parse(day + 'T00:00:00Z') + 86400000)
      .toISOString()
      .slice(0, 10),
    sessionKey = randomUUID(),
    at = (date: string, time: string) => Date.parse(`${date}T${time}:00+08:00`),
    operations = [
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey,
        eventKind: 'clock_in',
        siteId: f.site.id,
        occurredAt: at(
          day,
          options.start ?? (options.night ? '22:00' : '09:10')
        ),
      },
      ...(!options.night
        ? [
            {
              kind: 'add_event',
              clientRef: randomUUID(),
              sessionKey,
              eventKind: 'break_start',
              siteId: f.site.id,
              occurredAt: at(day, '12:00'),
            },
            {
              kind: 'add_event',
              clientRef: randomUUID(),
              sessionKey,
              eventKind: 'break_end',
              siteId: f.site.id,
              occurredAt: at(day, '13:00'),
            },
          ]
        : []),
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey,
        eventKind: 'clock_out',
        siteId: f.site.id,
        occurredAt: at(
          options.actualEndOn ?? (options.night ? next : day),
          options.end ?? (options.night ? '06:00' : '18:30')
        ),
      },
    ];
  const correction: any = await attendanceCommand(
    f.contexts.worker!,
    'correction.submit',
    {
      personId: f.person.id,
      businessDate: day,
      sourceFingerprint: (await daySource(f.contexts.worker!, f.person.id, day))
        .fingerprint,
      operations,
      reason: 'Synthetic manually reviewed evidence',
      attachmentIds: [],
      idempotencyKey: randomUUID(),
    }
  );
  await attendanceCommand(f.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic evidence approval',
    idempotencyKey: randomUUID(),
  });
  const input = {
      personId: f.person.id,
      businessDate: day,
      earlyOvertimeConfirmed: true,
      lateOvertimeConfirmed: true,
    },
    p: any = await attendanceCommand(f.admin, 'calculation.preview', input),
    saved: any = await attendanceCommand(f.admin, 'calculation.save', {
      ...input,
      expectedFingerprint: p.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }),
    drafts: any = await attendanceCommand(f.admin, 'drafts.create', {
      calculationId: saved.id,
      expectedFingerprint: p.sourceFingerprint,
      idempotencyKey: randomUUID(),
    });
  for (const id of drafts.ids) {
    await f.operationsCommand(f.admin, 'time.submit', {
      id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    await f.operationsCommand(f.admin, 'time.approve', {
      id,
      version: 2,
      idempotencyKey: randomUUID(),
    });
  }
  return {
    calculationId: saved.id,
    timesheetIds: drafts.ids as string[],
    sessionKey,
    preview: p,
    correctionId: correction.id,
  };
}
