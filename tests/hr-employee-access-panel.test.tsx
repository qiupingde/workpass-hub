import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Children, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EmployeeAccessPanel,
  parseEmployeeAccessPerson,
  parseEmployeeAccessSearch,
} from '../src/blocks/hr/workspace/employee-access';
import { createTeam } from '../src/blocks/hr/workspace/team';
import { PersonCombobox } from '../src/components/hr/person-combobox';

test('employee access panel is limited to authorized HR or administrators', () => {
  function hasPanel(role: string, permitted: boolean, tab = 'members') {
    const ctx = {
      teamTab: tab,
      can: (permission: string) =>
        permission === 'employee_access.issue' && permitted,
      w: { company: { id: 'synthetic' }, membership: { role }, people: [] },
    } as any;
    const element = createTeam(ctx).renderTeam();
    return Children.toArray(element.props.children).some(
      (child) => isValidElement(child) && child.type === EmployeeAccessPanel
    );
  }
  assert.equal(hasPanel('hr', true), true);
  assert.equal(hasPanel('admin', true, 'companySettings'), true);
  assert.equal(hasPanel('hr', false), false);
  assert.equal(hasPanel('finance', true), false);
});

test('person detail rejects old, wrong tenant or wrong person responses', () => {
  const value = {
    format: 'employee-access-person-v2',
    companyId: 'c1',
    personId: 'p1',
    account: null,
    member: null,
    unbound: null,
  };
  assert.ok(parseEmployeeAccessPerson(value, 'c1', 'p1'));
  assert.equal(
    parseEmployeeAccessPerson(
      { ...value, unbound: { available: true, enabled: false, version: 1 } },
      'c1',
      'p1'
    )?.unbound?.enabled,
    false
  );
  assert.equal(
    parseEmployeeAccessPerson(
      {
        ...value,
        unbound: { available: true, enabled: false, version: 1 },
        member: {
          personId: 'p1',
          membershipId: 'm',
          membershipVersion: 1,
          membershipActive: true,
          selfPayslipEnabled: false,
        },
      },
      'c1',
      'p1'
    ),
    null
  );
  assert.equal(parseEmployeeAccessPerson(value, 'c2', 'p1'), null);
  assert.equal(parseEmployeeAccessPerson(value, 'c1', 'p2'), null);
  assert.equal(
    parseEmployeeAccessPerson(
      { settings: {}, accounts: [], members: [] },
      'c1',
      'p1'
    ),
    null
  );
  assert.equal(
    parseEmployeeAccessPerson(
      {
        ...value,
        member: {
          personId: 'other',
          membershipId: 'm',
          membershipVersion: 1,
          membershipActive: true,
          selfPayslipEnabled: true,
        },
      },
      'c1',
      'p1'
    ),
    null
  );
});

test('person search rejects an old server response or wrong page', () => {
  const page = {
    items: [{ id: 'p', fullName: 'Worker', personnelCode: 'E01', version: 1 }],
    hasMore: false,
    page: 2,
  };
  assert.equal(parseEmployeeAccessSearch(page, 2)?.items[0]?.id, 'p');
  assert.equal(parseEmployeeAccessSearch(page, 1), null);
  assert.equal(
    parseEmployeeAccessSearch({ settings: {}, accounts: [], members: [] }, 1),
    null
  );
  assert.equal(
    parseEmployeeAccessSearch(
      {
        ...page,
        items: [
          { id: 'p', fullName: 'Worker', personnelCode: 'E01', version: 0 },
        ],
      },
      2
    ),
    null
  );
});

test('remote person selector retains the selected label while a new search loads', () => {
  const html = renderToStaticMarkup(
    <PersonCombobox
      value="person-55"
      onChange={() => {}}
      options={[]}
      selectedOption={{
        value: 'person-55',
        label: 'Worker 55',
        description: 'FIND-055',
      }}
      onSearchChange={() => {}}
      label="Person"
      placeholder="Search"
      emptyText="No results"
      limitText="Refine"
      loadingText="Loading"
    />
  );
  assert.match(html, /value="Worker 55"/);
  assert.match(html, /FIND-055/);
  assert.match(html, /aria-busy="true"/);
  const other = renderToStaticMarkup(
    <PersonCombobox
      value="person-56"
      onChange={() => {}}
      options={[]}
      selectedOption={{ value: 'person-55', label: 'Worker 55' }}
      label="Person"
      placeholder="Search"
      emptyText="No results"
      limitText="Refine"
    />
  );
  assert.doesNotMatch(other, /Worker 55/);
});
