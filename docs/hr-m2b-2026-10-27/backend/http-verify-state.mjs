import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const fixture = JSON.parse(
  readFileSync('work/m2b/private-fixture.json', 'utf8')
);
const result = JSON.parse(readFileSync('work/m2b/http-final.json', 'utf8'));
const company = fixture.companies.web,
  base = 'http://127.0.0.1:3108';
async function get(path) {
  const r = await fetch(base + path, {
    headers: { Cookie: fixture.accounts.admin.cookie, Origin: base },
  });
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.code, 0);
  return j.data;
}
async function check(name, fn) {
  const details = await fn();
  result.assertions.push({ name, status: 'passed', ...details });
}
const oldId = 'b2c394cd-0e39-4f72-b750-602e4ebafaab',
  newId = '07a1e9a2-bdb5-4259-ad14-7a54bc7ab7cc';
const time = async (id) =>
  (
    await get(
      '/api/hr/mobile/timesheets?' +
        new URLSearchParams({
          companyId: company.companyId,
          id,
          page: '1',
          pageSize: '1',
        })
    )
  ).items[0];
await check(
  'Actual Web approval preserved the original derived draft as void',
  async () => {
    const row = await time(oldId);
    assert.equal(row.id, oldId);
    assert.equal(row.status, 'void');
    return { httpStatus: 200, recordStatus: row.status };
  }
);
await check(
  'Actual Web replacement draft has 420 normal minutes and 60 break minutes, and remains in the submitted or approved workflow',
  async () => {
    const row = await time(newId);
    assert.equal(row.id, newId);
    assert.equal(row.normalMinutes, 420);
    assert.equal(row.breakMinutes, 60);
    assert.equal(row.otMinutes, 0);
    assert.ok(['submitted', 'approved'].includes(row.status));
    return {
      httpStatus: 200,
      recordStatus: row.status,
      normalMinutes: row.normalMinutes,
      breakMinutes: row.breakMinutes,
      otMinutes: row.otMinutes,
    };
  }
);
await check(
  'Actual approved Web correction changes effective out to 17:00 while immutable captured out remains 18:00',
  async () => {
    const item = company.eventReceipts.find(
      (r) =>
        company.syntheticEvents.find((e) => e.clientEventId === r.clientEventId)
          .kind === 'clock_out'
    );
    const row = await get(
      '/api/hr/attendance?' +
        new URLSearchParams({
          companyId: company.companyId,
          view: 'event',
          id: item.eventId,
        })
    );
    assert.equal(
      row.original.deviceCapturedAt,
      Date.parse('2026-10-26T18:00:00+08:00')
    );
    assert.equal(
      row.effective.occurredAt,
      Date.parse('2026-10-26T17:00:00+08:00')
    );
    assert.ok(row.effective.correctionId);
    return {
      httpStatus: 200,
      originalCapturedLocalTime: '2026-10-26 18:00 Asia/Singapore',
      effectiveLocalTime: '2026-10-26 17:00 Asia/Singapore',
      hasApprovedCorrection: true,
    };
  }
);
result.followUpStateReadAt = new Date().toISOString();
result.counts = {
  passed: result.assertions.filter((a) => a.status === 'passed').length,
  failed: result.assertions.filter((a) => a.status === 'failed').length,
};
writeFileSync(
  'work/m2b/http-final.json',
  JSON.stringify(result, null, 2) + '\n'
);
console.log(JSON.stringify({ counts: result.counts, followUpAssertions: 3 }));
