import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allocateCandidateFrozenLine } from '../src/modules/hr/project-cost/candidate-allocation';

const share = (
  sourceId: string,
  projectId: string,
  numerator: string,
  denominator: string
) => ({
  sourceId,
  projectId,
  projectCode: projectId,
  exactNumerator: numerator,
  exactDenominator: denominator,
});

test('candidate preserves frozen cents across projects with deterministic rounding ties and reversals', () => {
  const shares = [
    share('b', 'project-2', '1', '2'),
    share('a', 'project-1', '1', '2'),
  ];
  const input = {
    frozenCents: 1,
    frozenExactNumerator: '1',
    frozenExactDenominator: '1',
    shares,
  };
  const result = allocateCandidateFrozenLine(input);
  assert.deepEqual(
    result.map((r) => r.allocatedCents),
    [0, 1]
  );
  assert.deepEqual(
    allocateCandidateFrozenLine({
      ...input,
      shares: [...shares].reverse(),
    }).map((r) => r.allocatedCents),
    [1, 0]
  );
  assert.deepEqual(
    allocateCandidateFrozenLine({ ...input, frozenCents: -1 }).map(
      (r) => r.allocatedCents
    ),
    [0, -1]
  );
  assert.equal(
    result.reduce((sum, r) => sum + r.allocatedCents, 0),
    input.frozenCents
  );
});

test('candidate uses exact rational source weights and frozen window amount', () => {
  const rows = allocateCandidateFrozenLine({
    frozenCents: 84,
    frozenExactNumerator: '500',
    frozenExactDenominator: '6',
    shares: [share('a', 'p1', '50', '1'), share('b', 'p2', '100', '3')],
  });
  assert.deepEqual(
    rows.map((r) => r.allocatedCents),
    [50, 34]
  );
});

test('candidate conserves signed amounts and remains stable when input order changes', () => {
  for (let cents = -25; cents <= 25; cents++) {
    const shares = [
      share('a', 'p1', '1', '3'),
      share('b', 'p2', '1', '6'),
      share('c', 'p1', '1', '2'),
    ];
    const input = {
      frozenCents: cents,
      frozenExactNumerator: '1',
      frozenExactDenominator: '1',
      shares,
    };
    const first = allocateCandidateFrozenLine(input);
    const reversed = allocateCandidateFrozenLine({
      ...input,
      shares: [...shares].reverse(),
    });
    assert.equal(
      first.reduce((sum, row) => sum + row.allocatedCents, 0),
      cents
    );
    assert.deepEqual(
      Object.fromEntries(first.map((r) => [r.sourceId, r.allocatedCents])),
      Object.fromEntries(reversed.map((r) => [r.sourceId, r.allocatedCents]))
    );
    assert.ok(
      first.every((row) =>
        cents >= 0 ? row.allocatedCents >= 0 : row.allocatedCents <= 0
      )
    );
  }
});

test('candidate fails closed for missing attribution, duplicate sources and incomplete totals', () => {
  const input = {
    frozenCents: 1,
    frozenExactNumerator: '1',
    frozenExactDenominator: '1',
    shares: [share('a', 'p', '1', '1')],
  };
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [share('a', '', '1', '1')],
      }),
    /cost_invalid_attribution/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [share('a', 'p', '1', '2'), share('a', 'p2', '1', '2')],
      }),
    /cost_invalid_attribution/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [share('a', 'p', '1', '2')],
      }),
    /cost_incomplete_sources/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        frozenExactNumerator: '0',
        shares: [share('a', 'p', '0', '1')],
      }),
    /cost_zero_allocation_basis/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [share('a', 'p', '1', '0')],
      }),
    /cost_invalid_fraction/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        frozenCents: Number.MAX_SAFE_INTEGER + 1,
      }),
    /cost_invalid_amount/
  );
});

test('candidate allocates by project total before splitting sources and breaks project ties by code', () => {
  const shares = [
    { ...share('z1', 'id-z', '1', '4'), projectCode: 'A' },
    { ...share('z2', 'id-z', '1', '4'), projectCode: 'A' },
    { ...share('a1', 'id-a', '1', '2'), projectCode: 'B' },
  ];
  const input = {
    frozenCents: 1,
    frozenExactNumerator: '1',
    frozenExactDenominator: '1',
    shares,
  };
  for (const cents of [1, -1]) {
    const rows = allocateCandidateFrozenLine({ ...input, frozenCents: cents });
    assert.equal(
      rows
        .filter((r) => r.projectId === 'id-z')
        .reduce((sum, r) => sum + r.allocatedCents, 0),
      cents
    );
    assert.equal(
      rows
        .filter((r) => r.projectId === 'id-a')
        .reduce((sum, r) => sum + r.allocatedCents, 0),
      0
    );
  }
});

test('project totals are invariant to source splitting and independently match largest remainder', () => {
  for (let a = 1; a <= 5; a++)
    for (let b = 1; b <= 5; b++)
      for (let cents = -5; cents <= 5; cents++) {
        const absolute = Math.abs(cents),
          total = a + b;
        const floorA = Math.floor((absolute * a) / total),
          floorB = Math.floor((absolute * b) / total);
        const remainderA = (absolute * a) % total,
          remainderB = (absolute * b) % total;
        const extra = absolute - floorA - floorB;
        const expectedA =
          (floorA + (extra && remainderA >= remainderB ? 1 : 0)) *
            Math.sign(cents) || 0;
        const input = {
          frozenCents: cents,
          frozenExactNumerator: String(total),
          frozenExactDenominator: '1',
          shares: [
            { ...share('z2', 'id-z', String(a), '2'), projectCode: 'A' },
            { ...share('z1', 'id-z', String(a), '2'), projectCode: 'A' },
            { ...share('a1', 'id-a', String(b), '1'), projectCode: 'B' },
          ],
        };
        const split = allocateCandidateFrozenLine(input);
        const unsplit = allocateCandidateFrozenLine({
          ...input,
          shares: [
            { ...share('z', 'id-z', String(a), '1'), projectCode: 'A' },
            { ...share('a', 'id-a', String(b), '1'), projectCode: 'B' },
          ],
        });
        assert.equal(
          split
            .filter((r) => r.projectId === 'id-z')
            .reduce((sum, r) => sum + r.allocatedCents, 0),
          expectedA
        );
        assert.equal(unsplit[0]!.allocatedCents, expectedA);
        assert.equal(
          split.reduce((sum, r) => sum + r.allocatedCents, 0),
          cents
        );
      }
});

test('candidate requires unique and consistent project codes', () => {
  const input = {
    frozenCents: 1,
    frozenExactNumerator: '2',
    frozenExactDenominator: '1',
  };
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [
          { ...share('a', 'id1', '1', '1'), projectCode: 'X' },
          { ...share('b', 'id2', '1', '1'), projectCode: 'X' },
        ],
      }),
    /cost_ambiguous_project_code/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [
          { ...share('a', 'id1', '1', '1'), projectCode: 'X' },
          { ...share('b', 'id1', '1', '1'), projectCode: 'Y' },
        ],
      }),
    /cost_ambiguous_project_code/
  );
  assert.throws(
    () =>
      allocateCandidateFrozenLine({
        ...input,
        shares: [
          { ...share('a', 'id1', '1', '1'), projectCode: '' },
          { ...share('b', 'id2', '1', '1'), projectCode: 'Y' },
        ],
      }),
    /cost_invalid_attribution/
  );
});
