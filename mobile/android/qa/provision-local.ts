// Local QA provisioning for seed-local.mjs. There is no public sign-up, so the
// fixture creates its accounts and companies directly in the isolated Android
// QA database, the way the platform super admin would. Accounts get the QA
// password and no forced-change marker (they are fixtures, not real staff).
//
// Usage (repository root):
//   pnpm exec tsx e2e/support/with-android-env.ts node --import tsx \
//     mobile/android/qa/provision-local.ts account <email> <name> <password>
//   ... provision-local.ts company <ownerUserId> <name>
// Prints one JSON line.
import { hashPassword } from 'better-auth/crypto';
import { eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { account, user } from '@/config/db/schema';
import { createCompany } from '@/modules/hr/core/company';
import { getUuid } from '@/lib/hash';

if (!process.env.DATABASE_URL?.startsWith('file:work/e2e-android/'))
  throw new Error('provision-local only writes the isolated Android QA DB');

const [kind, ...rest] = process.argv.slice(2);
if (kind === 'account') {
  const [rawEmail, name, password] = rest;
  const email = rawEmail.toLowerCase();
  const [existing] = await db()
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  let userId = existing?.id;
  if (!userId) {
    userId = getUuid();
    const t = new Date();
    await db().insert(user).values({
      id: userId,
      name,
      email,
      emailVerified: true,
      type: 'user',
      createdAt: t,
      updatedAt: t,
    });
    await db()
      .insert(account)
      .values({
        id: getUuid(),
        accountId: userId,
        providerId: 'credential',
        userId,
        password: await hashPassword(password),
        createdAt: t,
        updatedAt: t,
      });
  }
  console.log(JSON.stringify({ userId, email }));
} else if (kind === 'company') {
  const [ownerUserId, name] = rest;
  const company = await createCompany(
    ownerUserId,
    { name, uen: '', cpfNumber: '' },
    { provisionedBy: 'android-qa-fixture' }
  );
  console.log(JSON.stringify({ id: company.id }));
} else throw new Error('usage: account|company');
process.exit(0);
