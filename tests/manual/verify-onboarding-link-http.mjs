import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';

const dir = resolve('work/business-journey-20261029/onboarding-link-http-qa');
const f = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
const link = JSON.parse(
  await readFile(resolve(dir, 'link-fixture.json'), 'utf8')
);
assert.ok(
  f.environment.DATABASE_URL.replaceAll('\\', '/').includes(
    '/onboarding-link-http-qa/synthetic.db'
  )
);
const db = createClient({ url: f.environment.DATABASE_URL });
const query = async (sql, args) => (await db.execute({ sql, args })).rows;
const [person] = await query(
  'select id,full_name,version,passport_expiry from hr_person where company_id=? and id=?',
  [link.companyId, link.personId]
);
assert.equal(person.full_name, 'Existing Synthetic Person');
assert.equal(person.version, link.version);
assert.equal(person.passport_expiry, '2029-01-01');
const matching = await query(
  'select id from hr_person where company_id=? and passport_number=?',
  [link.companyId, link.passport]
);
assert.equal(matching.length, 1);
const [draft] = await query(
  'select status,person_id,application_id,document_id from hr_onboarding_draft where company_id=? and id=?',
  [link.companyId, link.draftId]
);
assert.equal(draft.status, 'committed');
assert.equal(draft.person_id, link.personId);
const [application] = await query(
  'select person_id,snapshot_json from hr_application where company_id=? and id=?',
  [link.companyId, draft.application_id]
);
assert.equal(application.person_id, link.personId);
const snapshot = JSON.parse(application.snapshot_json);
assert.equal(snapshot.existingPersonLink.reason, '合成护照编号一致，人工核对');
assert.equal(snapshot.reviewedPerson.fullName, 'Reviewed Synthetic Worker');
const [document] = await query(
  'select person_id,application_id from hr_document where company_id=? and id=?',
  [link.companyId, draft.document_id]
);
assert.equal(document.person_id, link.personId);
assert.equal(document.application_id, draft.application_id);
const events = await query(
  'select event_type from hr_timeline where company_id=? and person_id=? and event_type=?',
  [link.companyId, link.personId, 'person_onboarding_linked']
);
assert.equal(events.length, 1);
console.log(
  JSON.stringify({
    synthetic: true,
    onePerson: true,
    originalProfileUnchanged: true,
    applicationLinked: true,
    sourceDocumentLinked: true,
    reviewSnapshotRetained: true,
    linkTimeline: true,
  })
);
db.close();
