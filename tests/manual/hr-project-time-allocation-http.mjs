import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const tag = process.env.PROJECT_TIME_QA_TAG || 'default';
if (!/^[a-z0-9-]{1,32}$/.test(tag)) throw new Error('Invalid QA tag');
const dir = resolve('work/business-journey-20261029/project-time-http-qa', tag);
const f = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
const origin = 'http://127.0.0.1:3523';
assert.equal(f.environment.AUTH_URL, origin);
assert.equal(
  f.environment.DATABASE_URL,
  'file:' + resolve(dir, 'synthetic.db').replaceAll('\\', '/')
);
async function login(id) {
  const actor = f.actors.find((x) => x.id === id);
  const r = await fetch(origin + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: actor.email, password: f.password }),
  });
  assert.equal(r.status, 200);
  return r.headers
    .getSetCookie()
    .map((x) => x.split(';')[0])
    .join('; ');
}
const admin = await login('journey-admin'),
  supervisor = await login('journey-supervisor'),
  hr = await login('journey-hr'),
  worker = await login('journey-worker');
async function post(path, cookie, body, expected = 200) {
  const r = await fetch(origin + path, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await r.json();
  assert.equal(
    r.status,
    expected,
    JSON.stringify({ path, status: r.status, message: json.message })
  );
  return json.data;
}
async function get(cookie, companyId, timesheetId, expected = 200) {
  const query = new URLSearchParams({ companyId, timesheetId });
  const r = await fetch(origin + '/api/hr/project-time-allocation?' + query, {
    headers: { origin, cookie },
  });
  const json = await r.json();
  assert.equal(
    r.status,
    expected,
    JSON.stringify({ status: r.status, message: json.message })
  );
  if (expected === 200)
    assert.match(r.headers.get('cache-control'), /no-store/);
  return json.data;
}
const command = (cookie, action, data, status = 200) =>
  post(
    '/api/hr/command',
    cookie,
    { companyId: f.companyId, action, data },
    status
  );
const catalog = (data) =>
  post('/api/hr/project-cost-catalog', admin, {
    companyId: f.companyId,
    data: {
      version: 0,
      status: 'active',
      idempotencyKey: randomUUID(),
      ...data,
    },
  });
const project = await catalog({
  kind: 'project',
  code: 'QA-P',
  name: 'Synthetic project',
});
const group = await catalog({
  kind: 'group',
  code: 'QA-G',
  name: 'Synthetic group',
});
const link = await catalog({
  kind: 'link',
  projectId: project.id,
  groupId: group.id,
});
const job = await catalog({
  kind: 'job',
  projectGroupId: link.id,
  code: 'QA-J',
  name: 'Synthetic work',
});
const time = await command(supervisor, 'time.save', {
  personId: f.personId,
  siteId: f.siteId,
  date: '2026-10-28',
  normalMinutes: 300,
  otMinutes: 0,
  breakMinutes: 0,
  startTime: '08:00',
  endTime: '13:00',
  idempotencyKey: randomUUID(),
});
await command(supervisor, 'time.submit', {
  id: time.id,
  version: 1,
  idempotencyKey: randomUUID(),
});
await command(hr, 'time.approve', {
  id: time.id,
  version: 2,
  idempotencyKey: randomUUID(),
});
const initial = await get(admin, f.companyId, time.id);
assert.equal(initial.status, 'approved');
assert.equal(initial.timesheet.version, 3);
const body = {
  companyId: f.companyId,
  data: {
    timesheetId: time.id,
    timesheetVersion: 3,
    expectedRevision: 0,
    idempotencyKey: randomUUID(),
    allocations: [{ jobId: job.id, normalMinutes: 180, overtimeMinutes: 0 }],
  },
};
const saved = await post('/api/hr/project-time-allocation', admin, body);
assert.deepEqual(
  await post('/api/hr/project-time-allocation', admin, body),
  saved
);
const loaded = await get(admin, f.companyId, time.id);
assert.equal(loaded.current.stale, false);
assert.equal(loaded.current.allocations[0].jobId, job.id);
assert.deepEqual(loaded.current.unallocated, {
  normalMinutes: 120,
  overtimeMinutes: 0,
});
await get(worker, f.companyId, time.id, 403);
await post('/api/hr/project-time-allocation', worker, body, 403);
await get(supervisor, f.companyId, time.id, 403);
await post(
  '/api/hr/project-time-allocation',
  admin,
  { ...body, data: { ...body.data, idempotencyKey: randomUUID() } },
  409
);
const corrected = await post('/api/hr/project-time-allocation', hr, {
  ...body,
  data: {
    ...body.data,
    expectedRevision: 1,
    idempotencyKey: randomUUID(),
    allocations: [{ jobId: job.id, normalMinutes: 300, overtimeMinutes: 0 }],
  },
});
assert.equal(corrected.revision, 2);
assert.equal(
  (await get(hr, f.companyId, time.id)).current.unallocated.normalMinutes,
  0
);
const project2 = await catalog({
  kind: 'project',
  code: 'QA-P2',
  name: 'Second project',
});
const link2 = await catalog({
  kind: 'link',
  projectId: project2.id,
  groupId: group.id,
});
const job2 = await catalog({
  kind: 'job',
  projectGroupId: link2.id,
  code: 'QA-J',
  name: 'Second project work',
});
await post('/api/hr/project-time-allocation', hr, {
  ...body,
  data: {
    ...body.data,
    expectedRevision: 2,
    idempotencyKey: randomUUID(),
    allocations: [
      { jobId: job.id, normalMinutes: 180, overtimeMinutes: 0 },
      { jobId: job2.id, normalMinutes: 120, overtimeMinutes: 0 },
    ],
  },
});
const shared = await get(admin, f.companyId, time.id);
assert.equal(shared.current.revision, 3);
const parts = new Map(
  shared.current.allocations.map((item) => [item.project.id, item])
);
assert.equal(parts.size, 2);
assert.equal(parts.get(project.id).group.id, group.id);
assert.equal(parts.get(project2.id).group.id, group.id);
assert.equal(parts.get(project.id).normalMinutes, 180);
assert.equal(parts.get(project2.id).normalMinutes, 120);
assert.equal(shared.current.unallocated.normalMinutes, 0);
await post('/api/hr/project-cost-catalog', admin, {
  companyId: f.companyId,
  data: {
    kind: 'group',
    id: group.id,
    code: 'QA-G',
    name: 'Renamed shared group',
    version: 1,
    status: 'active',
    idempotencyKey: randomUUID(),
  },
});
const afterRename = await get(admin, f.companyId, time.id);
assert.equal(afterRename.current.revision, 3);
assert.deepEqual(afterRename.current.allocations, shared.current.allocations);
console.log(
  JSON.stringify({
    synthetic: true,
    supervisorCreatesAndSubmits: true,
    hrApproves: true,
    adminClassifiesAndReads: true,
    partialRemainder: true,
    retryIdempotent: true,
    staleRevisionRejected: true,
    employeeDenied: true,
    supervisorDenied: true,
    hrCorrectsClassification: true,
    sharedGroupTwoProjectsAndHistoricalSnapshot: true,
  })
);
