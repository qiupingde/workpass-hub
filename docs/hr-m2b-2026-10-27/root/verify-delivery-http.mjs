import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const f = JSON.parse(readFileSync('work/m2b/private-fixture.json', 'utf8'));
const companyId = f.companies.web.companyId;
const base = 'http://127.0.0.1:3108';
const cases = [];
const build = process.argv[2] ?? 'work/m2b/build-verified';
async function get(path, query, role = 'admin') {
  const response = await fetch(
    base + path + '?' + new URLSearchParams({ companyId, ...query }),
    {
      headers: { Cookie: f.accounts[role].cookie, Origin: base },
    }
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const json = await response.json();
  assert.equal(json.code, 0);
  return json.data;
}
async function check(name, run) {
  cases.push({ name, status: 'pass', evidence: await run() });
}
await check('Old 480-minute draft remains void', async () => {
  const id = 'b2c394cd-0e39-4f72-b750-602e4ebafaab';
  const r = (await get('/api/hr/mobile/timesheets', { id })).items[0];
  assert.equal(r.status, 'void');
  return { id, status: r.status };
});
await check(
  'New 420-minute draft was actually approved through Web',
  async () => {
    const id = '07a1e9a2-bdb5-4259-ad14-7a54bc7ab7cc';
    const r = (await get('/api/hr/mobile/timesheets', { id })).items[0];
    assert.equal(r.status, 'approved');
    assert.equal(r.normalMinutes, 420);
    assert.equal(r.breakMinutes, 60);
    assert.equal(r.otMinutes, 0);
    return {
      id,
      status: r.status,
      normalMinutes: r.normalMinutes,
      breakMinutes: r.breakMinutes,
      otMinutes: r.otMinutes,
    };
  }
);
await check(
  'Original 18:00 and approved effective 17:00 both survive restart',
  async () => {
    const r = await get('/api/hr/attendance', {
      view: 'event',
      id: '5ac3c57e-a628-47f8-8aa7-73ec631fa417',
    });
    assert.equal(
      r.original.deviceCapturedAt,
      Date.parse('2026-10-26T18:00:00+08:00')
    );
    assert.equal(
      r.effective.occurredAt,
      Date.parse('2026-10-26T17:00:00+08:00')
    );
    assert.equal(
      r.effective.correctionId,
      'b9a69abe-157b-4483-8bd1-01be95b937b6'
    );
    return { original: '18:00', effective: '17:00', zone: 'Asia/Singapore' };
  }
);
await check('Employee request withdrawal persists', async () => {
  const r = await get(
    '/api/hr/attendance',
    { view: 'correction', id: 'adcf6c57-d274-4e60-83ef-e0e01faa38cd' },
    'employee'
  );
  assert.equal(r.status, 'cancelled');
  assert.equal(r.canCancel, false);
  assert.equal(r.canReview, false);
  return { status: r.status };
});
await check(
  'Missing-location original remains review evidence after request withdrawal',
  async () => {
    const r = await get(
      '/api/hr/attendance',
      { view: 'event', id: '48f4b827-d1d2-414f-9f12-e9d91f847f0f' },
      'employee'
    );
    assert.equal(r.disposition, 'review_required');
    return { disposition: r.disposition };
  }
);
await check('Employee still has no accepted open clock', async () => {
  const r = await get(
    '/api/hr/attendance',
    { view: 'configuration' },
    'employee'
  );
  assert.equal(r.openClock, null);
  assert.equal(r.canManageFences, false);
  assert.equal(r.canReviewCorrections, false);
  return {
    openClock: null,
    canManageFences: false,
    canReviewCorrections: false,
  };
});
await check(
  'Saved calculation remains discoverable after another day changes; stale result is read-only',
  async () => {
    const month = await get(
      '/api/hr/attendance',
      { view: 'days', month: '2026-10', personId: f.companies.web.personId },
      'employee'
    );
    const day = month.days.find((d) => d.businessDate === '2026-10-26');
    assert.ok(day.latestCalculationId);
    const r = await get(
      '/api/hr/attendance',
      { view: 'calculation', id: day.latestCalculationId },
      'employee'
    );
    assert.equal(r.netObservedMinutes, 420);
    assert.equal(r.sourceCurrent, false);
    assert.equal(r.canSave, false);
    assert.equal(r.canCreateDrafts, false);
    return {
      id: r.id,
      businessDate: r.businessDate,
      netObservedMinutes: r.netObservedMinutes,
      sourceCurrent: r.sourceCurrent,
      canCreateDrafts: r.canCreateDrafts,
    };
  }
);
const hash = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
const result = {
  at: new Date().toISOString(),
  scope:
    'Read-only HTTP assertions against final local production build; synthetic QA only; UI writes were performed separately through CUA.',
  build,
  serverEntrySha256: hash(build + '/server/index.mjs'),
  sourceManifestSha256: hash('work/m2b/frozen-web-runtime.json'),
  cases,
  passed: cases.length,
  failed: 0,
};
writeFileSync('work/m2b/http-delivery.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ passed: result.passed, failed: result.failed }));
