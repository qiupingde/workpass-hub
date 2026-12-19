import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  availableCalendarTeams,
  matchesCalendarDate,
  selectedCalendarTeam,
} from '../src/blocks/hr/leave-workspace/calendar';

test('team filter fails closed across session, company and authorization changes', () => {
  const key = JSON.stringify(['co', 'user', 'session-a']);
  const selected = { scopeKey: key, id: 'team-a' };
  assert.equal(selectedCalendarTeam(key, selected, true), 'team-a');
  assert.equal(
    selectedCalendarTeam(
      JSON.stringify(['co', 'other', 'session-a']),
      selected,
      true
    ),
    ''
  );
  assert.equal(
    selectedCalendarTeam(
      JSON.stringify(['co', 'user', 'session-b']),
      selected,
      true
    ),
    ''
  );
  assert.equal(
    selectedCalendarTeam(
      JSON.stringify(['other', 'user', 'session-a']),
      selected,
      true
    ),
    ''
  );
  assert.equal(selectedCalendarTeam(key, selected, false), '');
  const data: any = {
    teams: [{ id: 'team-a', name: 'Private team' }],
    items: [],
  };
  const state = {
    authorized: true,
    fetching: false,
    error: null,
    success: true,
    data,
  };
  assert.equal(availableCalendarTeams(state).length, 1);
  assert.deepEqual(availableCalendarTeams({ ...state, authorized: false }), []);
  assert.deepEqual(availableCalendarTeams({ ...state, fetching: true }), []);
  assert.deepEqual(
    availableCalendarTeams({ ...state, error: new Error('403') }),
    []
  );
  assert.deepEqual(availableCalendarTeams({ ...state, success: false }), []);
  assert.deepEqual(
    availableCalendarTeams({
      ...state,
      data: { month: '2030-01', timezone: 'Asia/Singapore', items: [] },
    }),
    []
  );
});

test('calendar shows filtered dates only and keeps ordinary leave behaviour', async () => {
  const item: any = {
    startOn: '2030-01-07',
    endOn: '2030-01-09',
    segments: [
      { date: '2030-01-07' },
      { date: '2030-01-08' },
      { date: '2030-01-09' },
    ],
    teamVisibleDates: ['2030-01-07', '2030-01-09'],
  };
  assert.equal(matchesCalendarDate(item, '2030-01-07'), true);
  assert.equal(matchesCalendarDate(item, '2030-01-08'), false);
  assert.equal(matchesCalendarDate(item, '2030-01-09'), true);
  delete item.teamVisibleDates;
  assert.equal(matchesCalendarDate(item, '2030-01-08'), true);
  item.segments = [];
  assert.equal(matchesCalendarDate(item, '2030-01-08'), true);
  for (const lang of ['en', 'zh', 'bn', 'ms', 'hi', 'ta', 'th', 'my']) {
    const catalog = JSON.parse(await readFile(`messages/${lang}.json`, 'utf8'));
    for (const key of ['calendarTeam', 'calendarAllTeams', 'calendarTeamDates'])
      assert.ok(catalog['hr.leaveManagement.' + key], `${lang}:${key}`);
  }
});
