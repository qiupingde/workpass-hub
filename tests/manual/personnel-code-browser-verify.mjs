import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';

const dir = resolve('work/personnel-code-browser-qa');
const fixture = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
const draft = JSON.parse(await readFile(resolve(dir, 'draft.json'), 'utf8'));
const suffix = process.env.WORKPASS_PROBE_SUFFIX || '624';
assert.match(suffix, /^\d{3,6}$/);
assert.equal(fixture.synthetic, true);
assert.ok(
  fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/personnel-code-browser-qa/synthetic.db'
  )
);
const db = createClient({ url: fixture.environment.DATABASE_URL });
try {
  const query = async (sql, args) => (await db.execute({ sql, args })).rows;
  const [saved] = await query(
    'select status,person_id,application_id from hr_onboarding_draft where id=? and company_id=?',
    [draft.id, fixture.companyId]
  );
  assert.equal(saved.status, 'committed');
  const people = await query(
    'select personnel_code,full_name from hr_person where company_id=? and personnel_code in (?, ?, ?) order by full_name',
    [fixture.companyId, `SYN${suffix}`, `ß${suffix}`, `SS${suffix}`]
  );
  assert.deepEqual(
    people.map((p) => p.personnel_code).sort(),
    [`SYN${suffix}`, `ß${suffix}`].sort()
  );
  const [application] = await query(
    'select person_id from hr_application where id=? and company_id=?',
    [saved.application_id, fixture.companyId]
  );
  assert.equal(application.person_id, saved.person_id);
  console.log(
    JSON.stringify({
      synthetic: true,
      exactlyTwoPeople: true,
      correctedCode: true,
      draftCommitted: true,
      applicationLinked: true,
    })
  );
} finally {
  db.close();
}
