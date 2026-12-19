import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  projectTimeCsv,
  type ExportLabels,
} from '../src/blocks/hr/workspace/project-time-csv';

const labels: ExportLabels = {
  scope: 'Time only',
  received: 'Received',
  filters: 'Filters',
  sourceCount: 'Count',
  columns: [
    'Type',
    'Hierarchy',
    'Employee',
    'Code',
    'Date',
    'Normal',
    'Overtime',
    'Ids',
  ],
  detail: 'Detail',
  stale: 'Stale',
  unallocated: 'Unallocated',
  levels: ['Project', 'Group', 'Job'],
};
const name = (id: string, n: string) => ({
  id,
  version: 1,
  code: id,
  name: n,
  nameTranslations: {},
});
test('CSV retains project hierarchy, subtotals, unallocated time and stale sources and neutralizes spreadsheet formulas', () => {
  const project = name('p', '=Project'),
    group = name('g', 'Group'),
    job = name('j', 'Job');
  const report = {
    startOn: '2025-03-01',
    endOn: '2025-03-31',
    sourceCount: 2,
    unallocated: { normalMinutes: 10, overtimeMinutes: 5 },
    staleTimesheetIds: ['stale'],
    staleSources: [
      {
        id: 'stale',
        personId: 'p1',
        personName: '\t=BAD()',
        personnelCode: '@123',
        date: '2025-03-02',
      },
    ],
    groups: [
      {
        projectId: 'p',
        groupId: 'g',
        jobId: 'j',
        personId: 'p1',
        personName: 'Worker, "One"',
        personnelCode: '+001',
        date: '2025-03-01',
        normalMinutes: 50,
        overtimeMinutes: 15,
        labels: [{ project, group, job }],
      },
    ],
  };
  const csv = projectTimeCsv({
    report,
    locale: 'en',
    receivedAt: 0,
    employeeSearch: '=x',
    siteSearch: 'safe',
    labels,
  });
  assert.ok(csv.startsWith('\ufeff"Time only"\r\n'));
  assert.match(csv, /"Received","1970-01-01T00:00:00.000Z"/);
  assert.match(csv, /"Filters","2025-03-01","2025-03-31","'=x","safe"/);
  assert.match(csv, /"Unallocated","","","","","10","5",""/);
  assert.match(csv, /"Project","'=Project","","","","50","15"/);
  assert.match(csv, /"Group","'=Project \/ Group","","","","50","15"/);
  assert.match(
    csv,
    /"Detail","'=Project \/ Group \/ Job","Worker, ""One""","'\+001","2025-03-01","50","15"/
  );
  assert.match(csv, /"Stale","","'\t=BAD\(\)","'@123","2025-03-02"/);
});

test('CSV treats leading control characters in filters as untrusted spreadsheet text', () => {
  const report = {
    startOn: '2025-03-01',
    endOn: '2025-03-31',
    sourceCount: 0,
    unallocated: { normalMinutes: 0, overtimeMinutes: 0 },
    staleTimesheetIds: [],
    staleSources: [],
    groups: [],
  };
  const csv = projectTimeCsv({
    report,
    locale: 'en',
    receivedAt: 0,
    employeeSearch: '',
    siteSearch: '\tunsafe',
    labels,
  });
  assert.ok(csv.includes(`"'\tunsafe"`));
});
