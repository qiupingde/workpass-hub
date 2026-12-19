import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const dir = resolve('work/personnel-code-browser-qa');
const fixture = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
if (
  !fixture.synthetic ||
  !fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/personnel-code-browser-qa/synthetic.db'
  )
)
  throw new Error('Wrong fixture');
Object.assign(process.env, fixture.environment);
const { getContext } = await import('../../src/modules/hr/core');
const { onboardingCommand } = await import('../../src/modules/hr/onboarding');
const ctx = await getContext('synthetic-owner', fixture.companyId);
const suffix = process.env.WORKPASS_PROBE_SUFFIX || '624';
if (!/^\d{3,6}$/.test(suffix)) throw new Error('Invalid synthetic suffix');
if (suffix !== '624') {
  const { coreCommand } = await import('../../src/modules/hr/core');
  await coreCommand(ctx, 'person.save', {
    fullName: `Synthetic Existing ${suffix}`,
    personnelCode: `ß${suffix}`,
  });
}
const draft: any = await onboardingCommand(ctx, 'onboarding.save', {
  origin: 'passport',
  step: 'checklist',
  data: {
    person: {
      fullName: `Synthetic Duplicate Worker ${suffix}`,
      personnelCode: `SS${suffix}`,
      passportNumber: `SYNTHETIC${suffix}`,
      nationality: 'IND',
      gender: 'M',
      dob: '1990-02-03',
      passportExpiry: '2030-04-05',
    },
    application: { employerName: 'Synthetic Company', employerUen: 'TEST-UEN' },
    source: { kind: 'manual' },
    checklist: [
      {
        key: 'education',
        title: 'Education review',
        status: 'deferred',
        notes: 'Awaiting school document',
      },
      {
        key: 'sourceDocument',
        title: 'Archive original',
        status: 'deferred',
        notes: 'Worker will provide original photo later',
      },
    ],
    review: {
      identityConfirmed: true,
      applicationConfirmed: true,
      checklistConfirmed: true,
    },
  },
});
await writeFile(
  resolve(dir, 'draft.json'),
  JSON.stringify({ id: draft.id, version: draft.version })
);
console.log('Prepared synthetic duplicate draft.');
process.exit(0);
