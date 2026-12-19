import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const dir = 'work/business-journey-20261029/claim-web-attachment-new/';
const f = JSON.parse(await readFile(dir + 'private-fixture.json', 'utf8'));
const s = JSON.parse(await readFile(dir + 'recovery-summary.json', 'utf8'));
const origin = 'http://127.0.0.1:3399';
assert.equal(s.synthetic, true);
assert.equal(f.environment.AUTH_URL, origin);
assert.ok(
  f.environment.DATABASE_URL.replaceAll('\\', '/').includes(
    '/claim-web-attachment-new/synthetic.db'
  )
);
async function login(id) {
  const actor = f.actors.find((a) => a.id === id);
  const r = await fetch(origin + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email: actor.email, password: f.password }),
  });
  assert.equal(r.status, 200, 'login');
  return r.headers
    .getSetCookie()
    .map((x) => x.split(';')[0])
    .join('; ');
}
const worker = await login('journey-worker');
const supervisor = await login('journey-supervisor');
async function call(cookie, path, method = 'GET', body) {
  const r = await fetch(origin + path, {
    method,
    headers: {
      origin,
      cookie,
      ...(body && !(body instanceof FormData)
        ? { 'content-type': 'application/json' }
        : {}),
    },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
  const j = await r.json();
  assert.equal(r.status, 200, `${path}: ${r.status} ${j.message}`);
  assert.equal(j.code, 0);
  return j.data;
}
const query = new URLSearchParams({
  companyId: f.companyId,
  view: 'detail',
  id: s.requestId,
});
const detail = () => call(worker, '/api/hr/claims?' + query);
let d = await detail();
assert.equal(d.status, 'draft');
assert.equal(d.draft.receipts.length, 1);
assert.equal(d.attachments.length, 0);
const bytes = '%PDF-1.7\nSynthetic HTTP receipt only\n%%EOF';
const form = new FormData();
form.set('companyId', f.companyId);
form.set('requestId', s.requestId);
form.set('clientUploadId', randomUUID());
form.set(
  'file',
  new Blob([bytes], { type: 'application/pdf' }),
  'synthetic.pdf'
);
const upload = await call(worker, '/api/hr/claim-receipts', 'POST', form);
const cmd = async (cookie, action, input) =>
  call(cookie, '/api/hr/claims', 'POST', {
    companyId: f.companyId,
    action,
    input: { ...input, operationKey: randomUUID() },
  });
const added = await cmd(worker, 'attachment.add', {
  id: s.requestId,
  version: d.version,
  uploadToken: upload.uploadToken,
});
d = await detail();
assert.equal(d.version, added.version);
assert.equal(d.attachments.length, 1);
assert.equal(d.draft.receipts[0].attachmentIds.length, 0);
const draft = structuredClone(d.draft);
draft.receipts[0].attachmentIds = [added.attachmentId];
const edited = await cmd(worker, 'draft.edit', {
  id: s.requestId,
  version: d.version,
  draft,
});
d = await detail();
assert.equal(d.version, edited.version);
assert.deepEqual(d.draft.receipts[0].attachmentIds, [added.attachmentId]);
const q = new URLSearchParams({
  companyId: f.companyId,
  requestId: s.requestId,
  id: added.attachmentId,
});
const down = await fetch(origin + '/api/hr/claim-receipts?' + q, {
  headers: { origin, cookie: worker },
});
assert.equal(down.status, 200);
assert.equal(await down.text(), bytes);
const submitted = await cmd(worker, 'submit', {
  id: s.requestId,
  version: d.version,
});
d = await detail();
assert.equal(d.status, 'submitted');
const approved = await cmd(supervisor, 'decide', {
  id: s.requestId,
  version: submitted.version,
  decision: 'approve',
  reason: 'Synthetic HTTP test',
});
d = await detail();
assert.equal(d.status, 'approved');
assert.equal(d.version, approved.version);
console.log(
  JSON.stringify({
    synthetic: true,
    origin,
    upload: true,
    add: true,
    link: true,
    downloadBytesMatch: true,
    submitted: true,
    independentSupervisorApproved: true,
    finalStatus: d.status,
    versions: [edited.version, submitted.version, approved.version],
  })
);
