/** Add an independently approved synthetic payroll to the isolated fixture. */
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const path = resolve('work/payment-review-browser-qa/private-fixture.json');
const fixture = JSON.parse(await readFile(path, 'utf8'));
if (
  !fixture.synthetic ||
  !fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/payment-review-browser-qa/synthetic.db'
  )
)
  throw Error('Wrong fixture');
Object.assign(process.env, fixture.environment);
const { getContext, coreCommand } = await import('../../src/modules/hr/core');
const { operationsCommand } = await import('../../src/modules/hr/operations');
const { createPaymentReviewCandidate } =
  await import('../../src/modules/hr/operations/payment-review-candidate');
const maker = await getContext('synthetic-maker', fixture.companyId);
const checker = await getContext('synthetic-checker', fixture.companyId);
const createInBrowser = process.env.WORKPASS_REVIEW_BROWSER_DRAFT === '1';
const suffix = process.env.WORKPASS_REVIEW_SUFFIX || 'A';
if (!/^[A-Z0-9]{1,8}$/.test(suffix)) throw Error('Invalid synthetic suffix');
const personName = createInBrowser
  ? `Synthetic Browser Payee ${suffix}`
  : `Synthetic Verified Payee ${suffix}`;
const person = await coreCommand(maker, 'person.save', {
  fullName: personName,
  status: 'active',
});
const payroll = await operationsCommand(maker, 'payroll.create', {
  personId: person.id,
  period: '2020-01',
  grossCents: 10000,
  otherDeductionsCents: 0,
  notes: 'Synthetic only',
  idempotencyKey: randomUUID(),
});
await operationsCommand(checker, 'payroll.approve', {
  id: payroll.id,
  version: 1,
  ruleReviewNote: 'Synthetic independent review',
  idempotencyKey: randomUUID(),
});
const item = createInBrowser
  ? null
  : await createPaymentReviewCandidate(maker, {
      payrollId: payroll.id,
      version: 2,
      amountCents: 6000,
      paidOn: '2020-02-01',
      method: 'bank',
      reference: 'Synthetic only',
      idempotencyKey: randomUUID(),
    });
await writeFile(
  path,
  JSON.stringify({
    ...fixture,
    personName,
    validPayrollId: payroll.id,
    validCandidateId: item?.id ?? null,
  }),
  { mode: 0o600 }
);
console.log(
  createInBrowser
    ? 'Added independently approved synthetic payroll.'
    : 'Added synthetic payroll and candidate.'
);
process.exit(0);
