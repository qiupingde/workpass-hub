import assert from 'node:assert/strict';
import test from 'node:test';

import {
  workspaceIdentityState,
  workspaceWriteTarget,
} from '../src/blocks/hr/workspace/identity';

const employee = {
  company: { id: 'A' },
  companies: [{ id: 'A' }, { id: 'B' }],
  membership: {
    id: 'membership-A',
    userId: 'user',
    companyId: 'A',
    active: true,
  },
};
const base = {
  sessionPending: false,
  sessionError: null,
  userId: 'user',
  sessionId: 'session',
  requestedCompanyId: 'A',
  urlCompanyId: 'A',
  localCompanyId: 'A',
  querySuccess: true,
  queryError: false,
  queryFetching: false,
  placeholder: false,
  freshForSelection: true,
  workspace: employee,
};

test('workspace never displays a previous tenant while target and URL change', () => {
  assert.equal(workspaceIdentityState(base), 'ready');
  assert.notEqual(
    workspaceIdentityState({
      ...base,
      requestedCompanyId: 'B',
      urlCompanyId: 'B',
    }),
    'ready'
  );
  assert.notEqual(
    workspaceIdentityState({
      ...base,
      requestedCompanyId: 'B',
      urlCompanyId: 'B',
      localCompanyId: 'B',
      queryFetching: true,
      freshForSelection: false,
    }),
    'ready'
  );
  const b = {
    ...employee,
    company: { id: 'B' },
    membership: { ...employee.membership, id: 'membership-B', companyId: 'B' },
  };
  assert.equal(
    workspaceIdentityState({
      ...base,
      requestedCompanyId: 'B',
      urlCompanyId: 'B',
      localCompanyId: 'B',
      queryFetching: true,
      freshForSelection: false,
      workspace: b,
    }),
    'loading'
  );
  assert.equal(
    workspaceIdentityState({
      ...base,
      requestedCompanyId: 'B',
      urlCompanyId: 'B',
      localCompanyId: 'B',
      workspace: b,
    }),
    'ready'
  );
  assert.notEqual(
    workspaceIdentityState({
      ...base,
      requestedCompanyId: 'B',
      urlCompanyId: 'B',
      localCompanyId: 'B',
      workspace: employee,
    }),
    'ready'
  );
});

test('session errors, revoked memberships and stale or failed queries fail closed', () => {
  assert.equal(
    workspaceIdentityState({ ...base, sessionError: { status: 401 } }),
    'error'
  );
  assert.equal(
    workspaceIdentityState({ ...base, sessionPending: true }),
    'loading'
  );
  assert.equal(workspaceIdentityState({ ...base, queryError: true }), 'error');
  assert.equal(
    workspaceIdentityState({ ...base, placeholder: true }),
    'loading'
  );
  assert.equal(
    workspaceIdentityState({
      ...base,
      workspace: {
        ...employee,
        membership: { ...employee.membership, active: false },
      },
    }),
    'error'
  );
  assert.equal(
    workspaceIdentityState({
      ...base,
      workspace: {
        ...employee,
        membership: { ...employee.membership, userId: 'other' },
      },
    }),
    'error'
  );
});

test('no-company onboarding remains available only without a selected tenant', () => {
  const empty = { company: null, companies: [], membership: null };
  const input = {
    ...base,
    requestedCompanyId: '',
    urlCompanyId: null,
    localCompanyId: '',
    workspace: empty,
  };
  assert.equal(workspaceIdentityState(input), 'empty');
  assert.notEqual(
    workspaceIdentityState({ ...input, requestedCompanyId: 'B' }),
    'empty'
  );
  assert.equal(
    workspaceWriteTarget({
      access: 'empty',
      verifiedCompanyId: null,
      latestSelection: '',
      action: 'company.create',
    }),
    ''
  );
  assert.equal(
    workspaceWriteTarget({
      access: 'empty',
      verifiedCompanyId: null,
      latestSelection: '',
      action: 'person.save',
    }),
    null
  );
  assert.equal(
    workspaceWriteTarget({
      access: 'empty',
      verifiedCompanyId: null,
      latestSelection: 'B',
      action: 'company.create',
    }),
    null
  );
});

test('selection change blocks a stale event handler before the next render', () => {
  const old = {
    access: 'ready' as const,
    verifiedCompanyId: 'A',
    latestSelection: 'A',
    action: 'person.save',
  };
  assert.equal(workspaceWriteTarget(old), 'A');
  assert.equal(workspaceWriteTarget({ ...old, latestSelection: 'B' }), null);
  assert.equal(workspaceWriteTarget({ ...old, access: 'error' }), null);
  assert.equal(workspaceWriteTarget({ ...old, access: 'loading' }), null);
});
