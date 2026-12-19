import { createHmac, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';

const folder = 'work/business-journey-20261029/payslip-switch-live';
const fixture = JSON.parse(
  await readFile(`${folder}/private-fixture.json`, 'utf8')
);
Object.assign(process.env, fixture.environment);
const { db } = await import('../../../../src/core/db');
const { session } = await import('../../../../src/config/db/schema');
const { hrMembership } =
  await import('../../../../src/config/db/hr-core-schema');
const { getAuth } = await import('../../../../src/core/auth');
const [member] = await db()
  .select()
  .from(hrMembership)
  .where(
    and(
      eq(hrMembership.companyId, fixture.companyId),
      eq(hrMembership.personId, fixture.personId)
    )
  );
if (!member || !member.selfPayslipEnabled)
  throw Error('Synthetic member not available');
const token = randomUUID();
await db()
  .insert(session)
  .values({
    id: token,
    token,
    userId: 'journey-admin',
    expiresAt: new Date(Date.now() + 3600000),
  });
const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
const signed =
  token +
  '.' +
  createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64');
await writeFile(
  `${folder}/private-args.json`,
  JSON.stringify(
    {
      companyId: fixture.companyId,
      personId: fixture.personId,
      employeeNumber: fixture.employeeLogin.employeeNumber,
      password: fixture.password,
      membershipId: member.id,
      version: member.version,
      adminCookie: name + '=' + encodeURIComponent(signed),
    },
    null,
    2
  )
);
console.log('Synthetic test membership and isolated admin session prepared.');
process.exit(0);
