import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  fromLocalDateTime,
  localDateTime,
} from '../src/blocks/hr/attendance-workspace/time';

test('attendance correction uses company Singapore time across the UTC date boundary', () => {
  assert.equal(
    fromLocalDateTime('2026-11-01T00:15', 'Asia/Singapore'),
    Date.parse('2026-10-31T16:15:00Z')
  );
  assert.equal(
    localDateTime(Date.parse('2026-10-31T16:15:00Z'), 'Asia/Singapore'),
    '2026-11-01T00:15'
  );
});
test('attendance correction preserves a quarter-hour time zone', () => {
  assert.equal(
    fromLocalDateTime('2026-11-01T08:00', 'Asia/Kathmandu'),
    Date.parse('2026-11-01T02:15:00Z')
  );
});
test('attendance correction handles an eastern date-line zone', () => {
  assert.equal(
    fromLocalDateTime('2026-11-01T00:00', 'Pacific/Kiritimati'),
    Date.parse('2026-10-31T10:00:00Z')
  );
});
test('attendance correction rejects a nonexistent daylight-saving local minute', () => {
  assert.ok(
    Number.isNaN(fromLocalDateTime('2026-03-08T02:30', 'America/New_York'))
  );
});
test('attendance correction rejects an ambiguous daylight-saving local minute', () => {
  assert.ok(
    Number.isNaN(fromLocalDateTime('2026-11-01T01:30', 'America/New_York'))
  );
});
test('attendance correction accepts a unique local minute after the daylight-saving transition', () => {
  assert.equal(
    fromLocalDateTime('2026-03-08T03:30', 'America/New_York'),
    Date.parse('2026-03-08T07:30:00Z')
  );
});
test('attendance correction rejects a half-hour daylight-saving fold', () => {
  assert.ok(
    Number.isNaN(fromLocalDateTime('2026-04-05T01:45', 'Australia/Lord_Howe'))
  );
});
test('attendance correction rejects invalid dates, times and zones while accepting leap days', () => {
  for (const value of [
    '2026-02-30T09:00',
    '2026-11-01T25:00',
    '2026-11-01',
    '',
  ])
    assert.ok(Number.isNaN(fromLocalDateTime(value, 'Asia/Singapore')));
  assert.ok(Number.isNaN(fromLocalDateTime('2026-11-01T09:00', 'Not/A_Zone')));
  assert.equal(
    fromLocalDateTime('2028-02-29T09:00', 'Asia/Singapore'),
    Date.parse('2028-02-29T01:00:00Z')
  );
});
