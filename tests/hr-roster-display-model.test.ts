import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rosterDisplay } from '../src/blocks/hr/leave-workspace/roster-display-model';

const capability = {
  selectedFormat: 'roster-v2',
  roster: { read: true, submit: false },
};
const sample = {
  calculationMode: 'roster',
  policyId: 'p',
  durationMinutes: 180,
  segments: [
    {
      businessDate: '2030-01-07',
      date: '2030-01-07',
      startMinute: 1320,
      endMinute: 1440,
      chargeMinutes: 120,
    },
    {
      businessDate: '2030-01-07',
      date: '2030-01-08',
      startMinute: 0,
      endMinute: 60,
      chargeMinutes: 60,
    },
  ],
};
test('roster display requires negotiated read, policy identity, complete non-overlapping business date segments', () => {
  assert.deepEqual(
    rosterDisplay(sample, capability, 'roster', 'p')?.segments,
    sample.segments
  );
  const yearEnd = {
    ...sample,
    durationMinutes: 60,
    segments: [
      {
        businessDate: '2029-12-31',
        date: '2030-01-01',
        startMinute: 0,
        endMinute: 60,
        chargeMinutes: 60,
      },
    ],
  };
  assert.deepEqual(
    rosterDisplay(yearEnd, capability, 'roster', 'p')?.segments,
    yearEnd.segments
  );
  assert.equal(
    rosterDisplay(
      {
        ...yearEnd,
        segments: [{ ...yearEnd.segments[0], date: '2030-01-02' }],
      },
      capability,
      'roster',
      'p'
    ),
    null
  );
  assert.ok(
    rosterDisplay(
      {
        ...sample,
        yearBreakdown: [
          { year: 2030, chargeMinutes: 180, availableMinutes: 200 },
        ],
      },
      capability,
      'roster',
      'p'
    )
  );
  assert.equal(
    rosterDisplay(
      {
        ...sample,
        yearBreakdown: [
          { year: 2030, chargeMinutes: 179, availableMinutes: 200 },
        ],
      },
      capability,
      'roster',
      'p'
    ),
    null
  );
  for (const [preview, cap, mode, id] of [
    [
      sample,
      { selectedFormat: 'fixed-v1', roster: { read: false } },
      'roster',
      'p',
    ],
    [sample, capability, 'fixed', 'p'],
    [sample, capability, 'roster', 'other'],
    [{ ...sample, calculationMode: 'fixed' }, capability, 'roster', 'p'],
    [{ ...sample, durationMinutes: 179 }, capability, 'roster', 'p'],
    [
      {
        ...sample,
        segments: [{ ...sample.segments[0], businessDate: '2030-02-30' }],
      },
      capability,
      'roster',
      'p',
    ],
    [
      { ...sample, segments: [{ ...sample.segments[0], chargeMinutes: 2 }] },
      capability,
      'roster',
      'p',
    ],
    [
      {
        ...sample,
        segments: [
          sample.segments[0],
          { ...sample.segments[0], startMinute: 1380, chargeMinutes: 60 },
        ],
        durationMinutes: 180,
      },
      capability,
      'roster',
      'p',
    ],
  ] as const)
    assert.equal(rosterDisplay(preview, cap, mode, id), null);
});
