import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';

const fixture = JSON.parse(
  await readFile(
    resolve('work/payment-review-browser-qa/private-fixture.json'),
    'utf8'
  )
);
assert.equal(fixture.synthetic, true);
assert.ok(
  fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/payment-review-browser-qa/synthetic.db'
  )
);
const db = createClient({ url: fixture.environment.DATABASE_URL });
try {
  const query = async (sql, args) => (await db.execute({ sql, args })).rows;
  const [pending] = await query(
    'select status from hr_payment_review_candidate where company_id=? and id=?',
    [fixture.companyId, fixture.candidateId]
  );
  assert.equal(pending.status, 'pending');
  assert.equal(
    (
      await query(
        'select id from hr_payment where company_id=? and payroll_id=?',
        [fixture.companyId, fixture.payrollId]
      )
    ).length,
    0
  );
  const reviews = await query(
    'select status,maker_id,checker_id,payment_id from hr_payment_review_candidate where company_id=? and payroll_id=?',
    [fixture.companyId, fixture.validPayrollId]
  );
  assert.equal(reviews.length, 1);
  const [review] = reviews;
  assert.equal(review.status, 'posted');
  assert.equal(review.maker_id, 'synthetic-maker');
  assert.equal(review.checker_id, 'synthetic-checker');
  const payments = await query(
    'select id,amount_cents,status from hr_payment where company_id=? and payroll_id=?',
    [fixture.companyId, fixture.validPayrollId]
  );
  assert.equal(payments.length, 1);
  assert.equal(payments[0].id, review.payment_id);
  assert.equal(payments[0].amount_cents, 6000);
  assert.equal(payments[0].status, 'posted');
  console.log(
    JSON.stringify({
      synthetic: true,
      invalidEvidenceStillPending: true,
      invalidPayrollUnpaid: true,
      independentReviewer: true,
      exactlyOneSyntheticPayment: true,
    })
  );
} finally {
  db.close();
}
