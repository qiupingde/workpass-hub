import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const f = JSON.parse(
  await readFile(
    'work/business-journey-20261029/project-cost-http-qa/private-fixture.json',
    'utf8'
  )
);
const origin = 'http://127.0.0.1:3522';
assert.equal(f.environment.AUTH_URL, origin);
assert.ok(
  f.environment.DATABASE_URL.replaceAll('\\', '/').includes(
    '/project-cost-http-qa/synthetic.db'
  )
);
async function login(id) {
  const a = f.actors.find((x) => x.id === id);
  const r = await fetch(origin + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: a.email, password: f.password }),
  });
  assert.equal(r.status, 200);
  return r.headers
    .getSetCookie()
    .map((x) => x.split(';')[0])
    .join('; ');
}
const admin = await login('journey-admin'),
  worker = await login('journey-worker');
async function post(cookie, data, status = 200) {
  const r = await fetch(origin + '/api/hr/project-cost-catalog', {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ companyId: f.companyId, data }),
  });
  const b = await r.json();
  assert.equal(
    r.status,
    status,
    JSON.stringify({ status: r.status, message: b.message })
  );
  return b.data;
}
async function list(cookie, kind, status = 200) {
  const q = new URLSearchParams({ companyId: f.companyId, kind });
  const r = await fetch(origin + '/api/hr/project-cost-catalog?' + q, {
    headers: { origin, cookie },
  });
  const b = await r.json();
  assert.equal(
    r.status,
    status,
    JSON.stringify({ status: r.status, message: b.message })
  );
  return b.data;
}
const input = {
  kind: 'project',
  version: 0,
  status: 'active',
  code: 'QA1',
  name: 'Synthetic project',
  nameTranslations: { zh: '合成项目' },
  idempotencyKey: randomUUID(),
};
const p = await post(admin, input);
assert.deepEqual(await post(admin, input), p);
const g = await post(admin, {
  kind: 'group',
  version: 0,
  status: 'active',
  code: 'QA2',
  name: 'Synthetic group',
  idempotencyKey: randomUUID(),
});
const l = await post(admin, {
  kind: 'link',
  version: 0,
  status: 'active',
  projectId: p.id,
  groupId: g.id,
  idempotencyKey: randomUUID(),
});
await post(admin, {
  kind: 'job',
  version: 0,
  status: 'active',
  projectGroupId: l.id,
  code: 'QA3',
  name: 'Synthetic work',
  idempotencyKey: randomUUID(),
});
const projects = await list(admin, 'project');
assert.equal(projects.items.length, 1);
assert.equal(projects.items[0].nameTranslations.zh, '合成项目');
assert.equal((await list(admin, 'job')).items.length, 1);
await list(worker, 'project', 403);
await post(worker, { ...input, idempotencyKey: randomUUID() }, 403);
console.log(
  JSON.stringify({
    synthetic: true,
    adminCreateHierarchy: true,
    idempotentRetry: true,
    translationReadback: true,
    employeeReadAndWriteDenied: true,
  })
);
