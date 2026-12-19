// Runs only against the separately prepared synthetic project-cost fixture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const fixture = JSON.parse(
  await readFile(
    'work/business-journey-20261029/project-cost-http-qa/private-fixture.json',
    'utf8'
  )
);
const origin = 'http://127.0.0.1:3522';
assert.equal(
  process.env.PROJECT_COST_SYNTHETIC_QA,
  '1',
  'Run only after starting the isolated synthetic fixture server'
);
assert.equal(fixture.environment.AUTH_URL, origin);
assert.ok(
  fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/project-cost-http-qa/synthetic.db'
  )
);
async function login(id) {
  const actor = fixture.actors.find((item) => item.id === id);
  const response = await fetch(origin + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: actor.email, password: fixture.password }),
  });
  assert.equal(response.status, 200);
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}
const admin = await login('journey-admin'),
  worker = await login('journey-worker');
async function post(cookie, data, companyId = fixture.companyId) {
  const response = await fetch(origin + '/api/hr/project-cost-catalog', {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ companyId, data }),
  });
  const body = await response.json();
  return { status: response.status, data: body.data };
}
async function list(kind) {
  const query = new URLSearchParams({ companyId: fixture.companyId, kind });
  const response = await fetch(
    origin + '/api/hr/project-cost-catalog?' + query,
    { headers: { origin, cookie: admin } }
  );
  assert.equal(response.status, 200);
  return (await response.json()).data.items;
}
async function save(data) {
  const result = await post(admin, { ...data, idempotencyKey: randomUUID() });
  assert.equal(result.status, 200);
  return result.data;
}
const unique = randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
const base = { version: 0, status: 'active' };
const first = await save({
  ...base,
  kind: 'project',
  code: `A${unique}`,
  name: 'Synthetic North',
});
const second = await save({
  ...base,
  kind: 'project',
  code: `B${unique}`,
  name: 'Synthetic South',
});
const group = await save({
  ...base,
  kind: 'group',
  code: `G${unique}`,
  name: 'Synthetic Shared Group',
});
const firstLink = await save({
  ...base,
  kind: 'link',
  projectId: first.id,
  groupId: group.id,
});
const secondLink = await save({
  ...base,
  kind: 'link',
  projectId: second.id,
  groupId: group.id,
});
const work = await save({
  ...base,
  kind: 'job',
  projectGroupId: firstLink.id,
  code: `W${unique}`,
  name: 'Synthetic Work',
});
const edited = {
  kind: 'group',
  id: group.id,
  version: group.version,
  code: `G${unique}`,
  name: 'Synthetic Revised Group',
  nameTranslations: { zh: '合成共享组' },
  status: 'archived',
};
const denied = await post(worker, { ...edited, idempotencyKey: randomUUID() });
assert.equal(denied.status, 403);
const foreign = await post(
  admin,
  { ...edited, idempotencyKey: randomUUID() },
  randomUUID()
);
assert.ok([403, 404].includes(foreign.status));
await save(edited);
const persisted = (await list('group')).find((item) => item.id === group.id);
assert.equal(persisted.name, edited.name);
assert.equal(persisted.nameTranslations.zh, '合成共享组');
assert.equal(persisted.status, 'archived');
const links = (await list('link')).filter((item) => item.groupId === group.id);
assert.deepEqual(
  new Set(links.map((item) => item.id)),
  new Set([firstLink.id, secondLink.id])
);
assert.deepEqual(
  new Set(links.map((item) => item.projectId)),
  new Set([first.id, second.id])
);
assert.ok(links.every((item) => item.status === 'active'));
const rejectedWork = await post(admin, {
  ...base,
  kind: 'job',
  projectGroupId: secondLink.id,
  code: `X${unique}`,
  name: 'Should be rejected',
  idempotencyKey: randomUUID(),
});
assert.ok(rejectedWork.status >= 400 && rejectedWork.status < 500);
assert.ok((await list('job')).some((item) => item.id === work.id));
assert.ok(!(await list('job')).some((item) => item.code === `X${unique}`));
console.log(
  'Synthetic HTTP verification passed: shared group rename, translation and archive persist across two project links; historic work remains, new active work is rejected; employee and foreign-company writes rejected.'
);
