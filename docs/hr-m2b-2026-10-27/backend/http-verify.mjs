import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const base = 'http://127.0.0.1:3108';
const fixture = JSON.parse(
  readFileSync('work/m2b/private-fixture.json', 'utf8')
);
const web = fixture.companies.web,
  other = fixture.companies.android;
// Synthetic JPEG and correction IDs observed by root during this batch's actual UI flow.
const attachmentId = 'ddee89c0-c786-4f1f-8fca-3a21c0ecf2d8';
const correctionId = 'b9a69abe-157b-4483-8bd1-01be95b937b6';
const digest = (value) =>
  createHash('sha256')
    .update(
      typeof value === 'string' || Buffer.isBuffer(value)
        ? value
        : JSON.stringify(value)
    )
    .digest('hex');
const result = {
  startedAt: new Date().toISOString(),
  base,
  syntheticFixture: true,
  mode: 'read/rejected mutations/identical event replay only',
  assertions: [],
  limitations: [
    'This is HTTP authorization and replay evidence, not model/PAD/GPS spoofing validation.',
    'The Web correction status may change during the UI acceptance; checks intentionally do not assume pending status.',
  ],
};
const save = () =>
  writeFileSync(
    'work/m2b/http-final.json',
    JSON.stringify(result, null, 2) + '\n'
  );
async function request(path, { role = 'employee', body, origin = base } = {}) {
  const headers = {};
  if (role) headers.Cookie = fixture.accounts[role].cookie;
  if (origin !== null) headers.Origin = origin;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  let json;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch {}
  return {
    status: response.status,
    code: json?.code,
    data: json?.data,
    message: json?.message,
    contentType: response.headers.get('content-type'),
    cacheControl: response.headers.get('cache-control'),
    bytes,
  };
}
const query = (view, values = {}, companyId = web.companyId) =>
  '/api/hr/attendance?' + new URLSearchParams({ companyId, view, ...values });
const action = (name, data) => ({
  companyId: web.companyId,
  action: name,
  data,
});
async function check(name, fn) {
  try {
    const details = await fn();
    result.assertions.push({ name, status: 'passed', ...details });
  } catch (error) {
    result.assertions.push({
      name,
      status: 'failed',
      error: String(error.message).slice(0, 700),
    });
    result.finishedAt = new Date().toISOString();
    save();
    throw new Error(`HTTP assertion failed: ${name}`);
  }
  save();
}
async function deny(name, path, options, statuses = [403, 404]) {
  await check(name, async () => {
    const r = await request(path, options);
    assert.ok(
      statuses.includes(r.status),
      `Unexpected HTTP ${r.status}; business code ${r.code}`
    );
    return { httpStatus: r.status, businessCode: r.code ?? null };
  });
}
async function originals() {
  const rows = [];
  for (const item of web.eventReceipts) {
    const r = await request(query('event', { id: item.eventId }));
    assert.equal(r.status, 200);
    assert.equal(r.code, 0);
    const expected = web.syntheticEvents.find(
      (e) => e.clientEventId === item.clientEventId
    );
    assert.equal(r.data.original.deviceCapturedAt, expected.deviceCapturedAt);
    assert.equal(r.data.original.kind, expected.kind);
    assert.equal(r.data.original.siteId, expected.siteId);
    rows.push({
      id: r.data.id,
      source: r.data.source,
      receivedAt: r.data.receivedAt,
      original: r.data.original,
    });
  }
  return rows;
}

const before = await originals();
await check(
  'Employee can read four original synthetic events; values match captured fixture',
  async () => ({
    httpStatus: 200,
    eventCount: before.length,
    rawEvidenceSha256: digest(before),
  })
);
await deny(
  'Anonymous attendance read requires a session',
  query('configuration'),
  { role: null },
  [401]
);
await check(
  'Unbound finance configuration grants no attendance or recording capability',
  async () => {
    const r = await request(query('configuration'), { role: 'finance' });
    assert.equal(r.status, 200);
    assert.equal(r.data.personId, null);
    assert.equal(r.data.canRead, false);
    assert.equal(r.data.canRecordOwn, false);
    assert.equal(r.data.canManageFences, false);
    return {
      httpStatus: r.status,
      personBound: false,
      canRead: false,
      canRecordOwn: false,
    };
  }
);
await deny(
  'Finance time permission does not grant raw event details',
  query('event', { id: web.eventReceipts[0].eventId }),
  { role: 'finance' }
);
await deny(
  'Employee cannot query a different employee month',
  query('days', { personId: web.secondPersonId, month: '2026-10' }),
  {}
);
await deny(
  'A source ID from another company is not readable under this company',
  query('event', { id: other.eventReceipts[0].eventId }),
  {}
);
await deny(
  'Unknown company membership cannot be selected',
  query('configuration', {}, randomUUID()),
  {},
  [403]
);
await deny(
  'Cross-origin cookie mutation fails CSRF before identical replay',
  '/api/hr/attendance',
  {
    origin: 'https://attacker.example.invalid',
    body: action('event.sync', { events: web.syntheticEvents }),
  },
  [403]
);
await deny(
  'Employee cannot approve attendance corrections including their own employee record',
  '/api/hr/attendance',
  {
    body: action('correction.review', {
      id: correctionId,
      version: 1,
      decision: 'approved',
      reason: 'Rejected permission probe',
      idempotencyKey: randomUUID(),
    }),
  },
  [403]
);
await deny(
  'HR requester cannot self-approve the real UI correction',
  '/api/hr/attendance',
  {
    role: 'hr',
    body: action('correction.review', {
      id: correctionId,
      version: 1,
      decision: 'approved',
      reason: 'Rejected self-review probe',
      idempotencyKey: randomUUID(),
    }),
  },
  [403]
);
await deny(
  'Employee cannot save a real-source calculation',
  '/api/hr/attendance',
  {
    body: action('calculation.save', {
      personId: web.personId,
      businessDate: '2026-10-26',
      earlyOvertimeConfirmed: false,
      lateOvertimeConfirmed: false,
      expectedFingerprint: '0'.repeat(64),
      idempotencyKey: randomUUID(),
    }),
  },
  [403]
);
await check(
  'Identical offline payload returns original event IDs without appending evidence',
  async () => {
    const r = await request('/api/hr/attendance', {
      body: action('event.sync', { events: web.syntheticEvents }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.code, 0);
    assert.equal(r.data.items.length, 4);
    for (const item of r.data.items) {
      assert.equal(item.replayed, true);
      assert.equal(
        item.eventId,
        web.eventReceipts.find((x) => x.clientEventId === item.clientEventId)
          .eventId
      );
    }
    return {
      httpStatus: r.status,
      eventCount: 4,
      allReplayed: true,
      eventIdsSha256: digest(r.data.items.map((i) => i.eventId)),
    };
  }
);
await check(
  'Same event key with a different timestamp is not received even when HTTP is 200',
  async () => {
    const changed = {
      ...web.syntheticEvents[0],
      deviceCapturedAt: web.syntheticEvents[0].deviceCapturedAt + 1,
    };
    const r = await request('/api/hr/attendance', {
      body: action('event.sync', { events: [changed] }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.code, 0);
    assert.equal(r.data.items[0].eventId, null);
    assert.equal(r.data.items[0].disposition, 'not_received');
    assert.equal(r.data.items[0].retryable, false);
    assert.ok(
      r.data.items[0].reasonCodes.includes('event_key_or_version_conflict')
    );
    return {
      httpStatus: r.status,
      disposition: 'not_received',
      retryable: false,
      reasonCodes: r.data.items[0].reasonCodes,
    };
  }
);
const download = (companyId) =>
  '/api/hr/attendance-files?' +
  new URLSearchParams({ companyId, id: attachmentId });
await check(
  'Bound synthetic JPEG is readable by its employee through the authorized private route',
  async () => {
    const r = await request(download(web.companyId));
    assert.equal(r.status, 200);
    assert.equal(r.contentType, 'image/jpeg');
    assert.equal(r.cacheControl, 'private, no-store');
    assert.ok(r.bytes.length > 0);
    return {
      httpStatus: r.status,
      contentType: r.contentType,
      cacheControl: r.cacheControl,
      size: r.bytes.length,
      contentSha256: digest(r.bytes),
    };
  }
);
await deny(
  'Anonymous cannot download an existing bound attendance attachment',
  download(web.companyId),
  { role: null },
  [401]
);
await deny(
  'Unbound finance cannot download the real bound synthetic JPEG',
  download(web.companyId),
  { role: 'finance' },
  [403]
);
await deny(
  'Even an admin cannot resolve the same attachment ID under another company',
  download(other.companyId),
  { role: 'admin' },
  [404]
);
const after = await originals();
await check(
  'Original captured timestamps, location/device evidence and reception values are unchanged after probes',
  async () => {
    assert.deepEqual(after, before);
    return {
      httpStatus: 200,
      eventCount: after.length,
      rawEvidenceSha256: digest(after),
      matchesBefore: true,
    };
  }
);
await check(
  'The exact synthetic date still contains the same four raw event IDs',
  async () => {
    const r = await request(
      query('events', {
        personId: web.personId,
        businessDate: '2026-10-26',
        page: '1',
        pageSize: '50',
      })
    );
    assert.equal(r.status, 200);
    assert.equal(r.data.total, 4);
    assert.deepEqual(
      r.data.items.map((i) => i.id).sort(),
      web.eventReceipts.map((i) => i.eventId).sort()
    );
    return { httpStatus: r.status, total: r.data.total };
  }
);
result.finishedAt = new Date().toISOString();
result.counts = {
  passed: result.assertions.filter((a) => a.status === 'passed').length,
  failed: result.assertions.filter((a) => a.status === 'failed').length,
};
save();
console.log(
  JSON.stringify({ counts: result.counts, report: 'work/m2b/http-final.json' })
);
