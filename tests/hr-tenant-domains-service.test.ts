import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { eq } from 'drizzle-orm';

import type { TenantDomain } from '../src/config/hr/tenant-domains';

await mkdir('work/tenant-domain-tests', { recursive: true });
const directory = await mkdtemp(resolve('work/tenant-domain-tests/service-'));
const databasePath = join(directory, 'isolated.db');
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${databasePath}`,
  NODE_ENV: 'test',
  VITE_APP_URL: 'https://central.example.com',
  AUTH_URL: 'https://central.example.com',
  AUTH_TRUSTED_ORIGINS: 'https://preview.example.com',
});
let setup = createClient({ url: `file:${databasePath}` });
for (const file of (await readdir('migrations/d1'))
  .filter((file) => /^\d{4}_.*\.sql$/.test(file) && file < '0018_')
  .sort())
  await setup.executeMultiple(
    await readFile(join('migrations/d1', file), 'utf8')
  );
await setup.executeMultiple(`
  INSERT INTO hr_company (id,name,created_at,updated_at) VALUES ('tenant-a','Synthetic Alpha',1,1),('tenant-b','Synthetic Beta',1,1);
  INSERT INTO hr_membership (id,company_id,user_id,role,active,created_at,updated_at) VALUES
    ('admin-a','tenant-a','user-a','admin',1,1,1),('admin-b','tenant-b','user-b','admin',1,1,1),('hr-a','tenant-a','hr-user','hr',1,1,1);
`);
const preserved = (await setup.execute('SELECT * FROM hr_company ORDER BY id'))
  .rows;
await setup.execute('PRAGMA wal_checkpoint(TRUNCATE)');
setup.close();
const backupPath = join(directory, 'before-domains.backup.db');
await copyFile(databasePath, backupPath);
setup = createClient({ url: `file:${databasePath}` });
const migration = (
  await readFile('migrations/d1/0019_hr_tenant_domains.sql', 'utf8')
)
  .split('--> statement-breakpoint')
  .map((part) => part.trim())
  .filter(Boolean);
await assert.rejects(
  setup.batch(
    [...migration, 'INSERT INTO missing_domain_probe VALUES(1)'],
    'write'
  ),
  /no such table/i
);
assert.equal(
  (
    await setup.execute(
      "SELECT name FROM sqlite_master WHERE name='hr_tenant_domain'"
    )
  ).rows.length,
  0
);
await setup.batch(migration, 'write');
assert.deepEqual(
  (await setup.execute('SELECT * FROM hr_company ORDER BY id')).rows,
  preserved
);
await assert.rejects(setup.batch(migration, 'write'), /already exists/i);
// H owns role-policy integration; use its additive migration when present.
for (const file of [
  '0020_tenant_templates.sql',
  '0021_company_organization.sql',
]) {
  const files = await readdir('migrations/d1');
  if (files.includes(file))
    await setup.executeMultiple(
      await readFile(join('migrations/d1', file), 'utf8')
    );
}
setup.close();

const { db } = await import('../src/core/db');
const { AtomicGuardError } = await import('../src/core/db/atomic');
const { hrMembership, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrTenantDomain } =
  await import('../src/config/db/hr-tenant-domains-schema');
const { getContext } = await import('../src/modules/hr/core/context');
const { createTenantDomainService, findActiveDomain } =
  await import('../src/modules/hr/tenant-domains');
const {
  normalizeTenantHostname,
  DOMAIN_CHALLENGE_TTL_MS,
  DOMAIN_OWNERSHIP_TTL_MS,
  DOMAIN_VERIFY_RETRY_MS,
  DOMAIN_LIMIT_PER_COMPANY,
} = await import('../src/config/hr/tenant-domains');
const { resolveDomainTxt, parseTxt } =
  await import('../src/modules/hr/tenant-domains/dns');
const { runWithTenantRequestBinding } =
  await import('../src/core/tenant-domains/scope');
const adminA = await getContext('user-a', 'tenant-a');
const adminB = await getContext('user-b', 'tenant-b');
const hrA = await getContext('hr-user', 'tenant-a');
let time = Date.now();
const records = new Map<string, string[]>();
const service = createTenantDomainService({
  now: () => time,
  resolveTxt: async (name) => records.get(name) ?? [],
});
const add = async (hostname: string, ctx = adminA) =>
  (await service.tenantDomainCommand(ctx, {
    action: 'add',
    hostname,
  })) as TenantDomain;
const command = async (row: TenantDomain, action: string, ctx = adminA) =>
  (await service.tenantDomainCommand(ctx, {
    action,
    id: row.id,
    version: row.version,
  })) as TenantDomain;
async function verify(row: TenantDomain) {
  records.set(row.verificationRecord.name, [row.verificationRecord.value]);
  return command(row, 'verify');
}
after(async () => {
  await db().$client.close();
});

test('migration keeps backed-up company data and is atomic and repeat protected', async () => {
  const backup = createClient({ url: `file:${backupPath}` });
  try {
    assert.deepEqual(
      (await backup.execute('SELECT * FROM hr_company ORDER BY id')).rows,
      preserved
    );
    assert.equal(
      (
        await backup.execute(
          "SELECT name FROM sqlite_master WHERE name='hr_tenant_domain'"
        )
      ).rows.length,
      0
    );
  } finally {
    backup.close();
  }
});

test('hostnames normalize IDN, case and final dot; URL/private/port/wildcard inputs fail', () => {
  const maxChallengeHost =
    [63, 63, 63, 37].map((size) => 'a'.repeat(size)).join('.') + '.com';
  assert.equal(normalizeTenantHostname(maxChallengeHost), maxChallengeHost);
  assert.throws(() =>
    normalizeTenantHostname(
      'a' +
        maxChallengeHost.slice(0, maxChallengeHost.indexOf('.')) +
        maxChallengeHost.slice(maxChallengeHost.indexOf('.'))
    )
  );
  assert.throws(() =>
    normalizeTenantHostname(
      [63, 63, 63, 38].map((size) => 'a'.repeat(size)).join('.') + '.com'
    )
  );
  assert.equal(normalizeTenantHostname('  HR.Example.COM. '), 'hr.example.com');
  assert.equal(
    normalizeTenantHostname('bücher.example.com'),
    'xn--bcher-kva.example.com'
  );
  for (const input of [
    'https://hr.example.com',
    'hr.example.com/path',
    'u@hr.example.com',
    'hr.example.com:443',
    '*.example.com',
    'localhost',
    '127.0.0.1',
    '0x7f000001',
    '127.1',
    '[::1]',
    'a.local',
    'a.internal',
    'a.test',
    'a..com',
    'a\\.com',
    'a%2ecom',
    '-a.com',
    'a.com#b',
  ])
    assert.throws(() => normalizeTenantHostname(input), input);
});

test('dedicated permission, reservations and exact company isolation are enforced', async () => {
  await assert.rejects(add('staff.example.com', hrA), /Permission denied/);
  await assert.rejects(add('CENTRAL.example.com'), /reserved/);
  await assert.rejects(add('preview.example.com'), /reserved/);
  const row = await add('isolation.example.com');
  await assert.rejects(command(row, 'disable', adminB), /not found/);
  assert.equal((await service.listTenantDomains(adminB)).items.length, 0);
  await assert.rejects(
    add('ISOLATION.example.com.', adminB),
    /already registered/
  );
});

test('simultaneous normalized registration gives exactly one tenant ownership claim', async () => {
  const results = await Promise.allSettled([
    add('race.example.com'),
    add('RACE.EXAMPLE.COM.', adminB),
  ]);
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1
  );
  assert.equal(
    results.filter((result) => result.status === 'rejected').length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTenantDomain)
        .where(eq(hrTenantDomain.hostname, 'race.example.com'))
    ).length,
    1
  );
});

test('unverified domain cannot activate; success, disable, remove and re-add require fresh proof', async () => {
  let row = await add('lifecycle.example.com');
  assert.equal(await findActiveDomain(row.hostname), null);
  await assert.rejects(command(row, 'enable'), /Verify domain ownership/);
  row = await verify(row);
  assert.equal(row.status, 'verified');
  assert.equal(row.verificationExpiresAt, time + DOMAIN_OWNERSHIP_TTL_MS);
  row = await command(row, 'enable');
  assert.equal(
    (await findActiveDomain(row.hostname))?.companyId,
    adminA.companyId
  );
  row = await command(row, 'disable');
  assert.equal(await findActiveDomain(row.hostname), null);
  await command(row, 'remove');
  assert.equal(await findActiveDomain(row.hostname), null);
  const [tombstone] = await db()
    .select()
    .from(hrTenantDomain)
    .where(eq(hrTenantDomain.id, row.id));
  assert.equal(tombstone.status, 'disabled');
  assert.equal(tombstone.challenge, '');
  assert.ok(tombstone.deletedAt);
  await assert.rejects(command(row, 'enable'), /not found/);
  const replacement = await add(row.hostname, adminB);
  assert.notEqual(
    replacement.verificationRecord.value,
    row.verificationRecord.value
  );
  assert.equal(replacement.status, 'pending');
  const audit = (await service.listTenantDomains(adminA)).audit.filter(
    (entry) => entry.hostname === row.hostname
  );
  for (const action of [
    'add',
    'verify.started',
    'verify.succeeded',
    'enable',
    'disable',
    'remove',
  ])
    assert.ok(
      audit.some((entry) => entry.action === `company.domain.${action}`),
      action
    );
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, row.id));
  assert.ok(
    logs.every(
      (entry: any) =>
        !JSON.stringify(entry).includes(row.verificationRecord.value)
    )
  );
});

test('failed verification persists error and audit; cooldown, expiry, and rotation are explicit', async () => {
  let row = await add('missing.example.com');
  row = await command(row, 'verify');
  assert.equal(row.lastVerificationError, 'dns_record_missing');
  assert.equal(row.status, 'pending');
  await assert.rejects(command(row, 'verify'), /Wait 30 seconds/);
  time += DOMAIN_CHALLENGE_TTL_MS + 1;
  await assert.rejects(command(row, 'verify'), /expired/);
  const token = row.verificationRecord.value;
  row = await command(row, 'rotate');
  assert.notEqual(row.verificationRecord.value, token);
  assert.equal(row.lastCheckedAt, null);
  row = await verify(row);
  row = await command(row, 'enable');
  await db()
    .update(hrTenantDomain)
    .set({ verificationExpiresAt: Date.now() - 1 })
    .where(eq(hrTenantDomain.id, row.id));
  assert.equal(
    await findActiveDomain(row.hostname),
    null,
    'an enabled but expired binding fails closed without a background job'
  );
});

test('an enabled domain renews with its proven record without going offline', async () => {
  let row = await verify(await add('renewal.example.com'));
  row = await command(row, 'enable');
  const firstExpiry = row.verificationExpiresAt!;
  // Well past the 24h challenge window, still inside the 30 day ownership.
  time += DOMAIN_OWNERSHIP_TTL_MS - 24 * 60 * 60 * 1000;
  assert.equal(row.verificationRecord.expiresAt, firstExpiry);
  row = await command(row, 'verify');
  assert.equal(row.status, 'enabled');
  assert.equal(row.lastVerificationError, null);
  assert.equal(row.verificationExpiresAt, time + DOMAIN_OWNERSHIP_TTL_MS);
  assert.ok(row.verificationExpiresAt! > firstExpiry);
  assert.equal(row.verificationRecord.expiresAt, row.verificationExpiresAt);
  assert.equal(
    (await findActiveDomain(row.hostname))?.id,
    row.id,
    'renewal keeps serving the domain'
  );
  // Once ownership lapses without renewal, a fresh record is required.
  time += DOMAIN_OWNERSHIP_TTL_MS + 1;
  await assert.rejects(command(row, 'verify'), /expired/);
});

test('verification lookup outage persists safe reason without inventing success', async () => {
  const row = await add('outage.example.com');
  const failing = createTenantDomainService({
    now: () => time,
    resolveTxt: async () => {
      throw new Error('upstream detail');
    },
  });
  const updated = (await failing.tenantDomainCommand(adminA, {
    action: 'verify',
    id: row.id,
    version: row.version,
  })) as TenantDomain;
  assert.equal(updated.status, 'pending');
  assert.equal(updated.lastVerificationError, 'dns_unavailable');
  assert.equal(updated.verifiedAt, null);
  assert.ok(!JSON.stringify(updated).includes('upstream detail'));
});

test('removal during DNS lookup cannot resurrect a domain or publish stale proof', async () => {
  const row = await add('remove-race.example.com');
  let release!: (value: string[]) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pendingService = createTenantDomainService({
    now: () => time,
    resolveTxt: async () => {
      started();
      return new Promise<string[]>((resolve) => {
        release = resolve;
      });
    },
  });
  const pending = pendingService.tenantDomainCommand(adminA, {
    action: 'verify',
    id: row.id,
    version: row.version,
  });
  await ready;
  const claimed = (await service.listTenantDomains(adminA)).items.find(
    (item) => item.id === row.id
  )!;
  await command(claimed, 'remove');
  release([row.verificationRecord.value]);
  await assert.rejects(pending, /changed/);
  assert.equal(await findActiveDomain(row.hostname), null);
  assert.ok(
    !(await service.listTenantDomains(adminA)).items.some(
      (item) => item.id === row.id
    )
  );
});

test('permission revocation during DNS lookup prevents verification persistence', async () => {
  const row = await add('revoke-race.example.com');
  let release!: (value: string[]) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pendingService = createTenantDomainService({
    now: () => time,
    resolveTxt: async () => {
      started();
      return new Promise<string[]>((resolve) => {
        release = resolve;
      });
    },
  });
  const pending = pendingService.tenantDomainCommand(adminA, {
    action: 'verify',
    id: row.id,
    version: row.version,
  });
  await ready;
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, adminA.membershipId));
  release([row.verificationRecord.value]);
  await assert.rejects(pending, /access denied/);
  assert.equal(await findActiveDomain(row.hostname), null);
  await db()
    .update(hrMembership)
    .set({ active: true })
    .where(eq(hrMembership.id, adminA.membershipId));
});

test('parallel state updates permit a single version winner and reject stale edits', async () => {
  const row = await verify(await add('edit-race.example.com'));
  const results = await Promise.allSettled([
    command(row, 'enable'),
    command(row, 'disable'),
  ]);
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1
  );
  assert.equal(
    results.filter((result) => result.status === 'rejected').length,
    1
  );
});

test('an enabled custom host can reverify its own binding while retaining the domain version guard', async () => {
  let row = await verify(await add('self-verify.example.com'));
  row = await command(row, 'enable');
  time += DOMAIN_VERIFY_RETRY_MS + 1;
  const next = await runWithTenantRequestBinding(
    {
      companyId: row.companyId,
      origin: `https://${row.hostname}`,
      hostname: row.hostname,
      domainId: row.id,
      domainVersion: row.version,
      verificationExpiresAt: row.verificationExpiresAt!,
    },
    () => command(row, 'verify')
  );
  assert.equal(next.status, 'enabled');
  assert.equal(next.lastVerificationError, null);
  assert.equal(next.version, row.version + 2);
});

test('a central disable during custom-host verification defeats the claimed host version', async () => {
  let row = await verify(await add('disable-race.example.com'));
  row = await command(row, 'enable');
  time += DOMAIN_VERIFY_RETRY_MS + 1;
  let release!: (value: string[]) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pendingService = createTenantDomainService({
    now: () => time,
    resolveTxt: async () => {
      started();
      return new Promise<string[]>((resolve) => {
        release = resolve;
      });
    },
  });
  const pending = runWithTenantRequestBinding(
    {
      companyId: row.companyId,
      origin: `https://${row.hostname}`,
      hostname: row.hostname,
      domainId: row.id,
      domainVersion: row.version,
      verificationExpiresAt: row.verificationExpiresAt!,
    },
    () =>
      pendingService.tenantDomainCommand(adminA, {
        action: 'verify',
        id: row.id,
        version: row.version,
      })
  );
  await ready;
  const claimed = (await service.listTenantDomains(adminA)).items.find(
    (item) => item.id === row.id
  )!;
  await command(claimed, 'disable');
  release([row.verificationRecord.value]);
  await assert.rejects(pending, /changed/);
  assert.equal(await findActiveDomain(row.hostname), null);
  assert.equal(
    (await service.listTenantDomains(adminA)).items.find(
      (item) => item.id === row.id
    )!.status,
    'disabled'
  );
});

test('TXT parser joins strings; production resolver fixes destination and rejects unrelated/truncated answers', async () => {
  assert.equal(
    parseTxt('"workpass-" "domain-verification=123"'),
    'workpass-domain-verification=123'
  );
  assert.equal(
    parseTxt('"workpass-""domain-verification=123"'),
    'workpass-domain-verification=123'
  );
  assert.equal(parseTxt('"a\\032b"'), 'a b');
  assert.equal(parseTxt('unquoted'), null);
  const fetchOriginal = globalThis.fetch;
  let responseBody: any = {
    Status: 0,
    TC: false,
    CD: false,
    Question: [{ name: '_workpass-challenge.dns.example.com.', type: 16 }],
    Answer: [
      {
        name: '_workpass-challenge.dns.example.com.',
        type: 16,
        data: '"expected"',
      },
      {
        name: '_workpass-challenge.other.example.com.',
        type: 16,
        data: '"foreign"',
      },
    ],
  };
  globalThis.fetch = (async (input, init) => {
    const target = new URL(String(input));
    assert.equal(target.origin, 'https://cloudflare-dns.com');
    assert.equal(target.pathname, '/dns-query');
    assert.equal(target.searchParams.get('type'), 'TXT');
    assert.equal(init?.redirect, 'error');
    return Response.json(responseBody);
  }) as typeof fetch;
  try {
    assert.deepEqual(
      await resolveDomainTxt('_workpass-challenge.dns.example.com'),
      ['expected']
    );
    responseBody = { ...responseBody, TC: true };
    await assert.rejects(
      resolveDomainTxt('_workpass-challenge.dns.example.com'),
      /unavailable/
    );
    await assert.rejects(resolveDomainTxt('https://127.0.0.1/'), /Invalid DNS/);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test('expired never-verified reservation can be reclaimed and rotation cannot renew its original deadline', async () => {
  let row = await add('reclaim-expired.example.com');
  time += DOMAIN_CHALLENGE_TTL_MS - 1;
  row = await command(row, 'rotate');
  time += 2;
  assert.ok(row.verificationRecord.expiresAt > time);
  const replacement = await add(row.hostname, adminB);
  assert.equal(replacement.companyId, adminB.companyId);
  assert.notEqual(replacement.id, row.id);
  assert.notEqual(
    replacement.verificationRecord.value,
    row.verificationRecord.value
  );
  assert.equal(replacement.status, 'pending');
  await assert.rejects(command(row, 'verify'), /not found/);
  const [retired] = await db()
    .select()
    .from(hrTenantDomain)
    .where(eq(hrTenantDomain.id, row.id));
  assert.equal(retired.status, 'disabled');
  assert.equal(retired.deletedAt, time);
  assert.equal(retired.challenge, '');
  const auditRows = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, row.id));
  const removal = auditRows.find(
    (entry: any) => entry.action === 'company.domain.remove'
  );
  assert.ok(removal);
  assert.equal(removal.companyId, adminA.companyId);
  assert.equal(removal.actorUserId, 'system');
  assert.equal(removal.reason, 'challenge_expired');
  assert.ok(!JSON.stringify(removal).includes(row.verificationRecord.value));
  await command(replacement, 'remove', adminB);
});

test('verified ownership survives disable, rotation and failed rechecks without becoming reclaimable', async () => {
  for (const state of [
    'verified',
    'enabled',
    'disabled',
    'rotated',
    'failed',
  ] as const) {
    let row = await verify(await add(`protected-${state}.example.com`));
    if (state === 'enabled') row = await command(row, 'enable');
    if (state === 'disabled') row = await command(row, 'disable');
    if (state === 'rotated' || state === 'failed') {
      row = await command(row, 'disable');
      row = await command(row, 'rotate');
      assert.equal(row.verifiedAt, null);
    }
    if (state === 'failed') {
      records.delete(row.verificationRecord.name);
      row = await command(row, 'verify');
      assert.equal(row.status, 'pending');
    }
    time += DOMAIN_CHALLENGE_TTL_MS + 1;
    await assert.rejects(add(row.hostname, adminB), /already registered/);
    await command(row, 'remove');
  }
});

test('an expired unverified disabled reservation is released but imported prior ownership is retained in audit', async () => {
  let pending = await command(
    await add('disabled-unverified.example.com'),
    'disable'
  );
  time += DOMAIN_CHALLENGE_TTL_MS + 1;
  const replacement = await add(pending.hostname, adminB);
  await assert.rejects(command(pending, 'rotate'), /not found/);
  await command(replacement, 'remove', adminB);

  let imported = await add('protected-imported.example.com');
  await db()
    .update(hrTenantDomain)
    .set({
      status: 'verified',
      verifiedAt: time,
      verificationExpiresAt: time + DOMAIN_OWNERSHIP_TTL_MS,
    })
    .where(eq(hrTenantDomain.id, imported.id));
  imported = await command(imported, 'rotate');
  time += DOMAIN_CHALLENGE_TTL_MS + 1;
  await assert.rejects(add(imported.hostname, adminB), /already registered/);
  await command(imported, 'remove');
});

test('reclaim atomically defeats an old in-flight verification even when its rotated proof has not expired', async () => {
  let row = await add('reclaim-verifying.example.com');
  time += DOMAIN_CHALLENGE_TTL_MS - 1000;
  row = await command(row, 'rotate');
  let release!: (records: string[]) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pendingRecords = new Promise<string[]>((resolve) => {
    release = resolve;
  });
  const delayed = createTenantDomainService({
    now: () => time,
    resolveTxt: async () => {
      entered();
      return pendingRecords;
    },
  });
  const checking = delayed.tenantDomainCommand(adminA, {
    action: 'verify',
    id: row.id,
    version: row.version,
  });
  await started;
  time += 1001;
  const replacement = await add(row.hostname, adminB);
  assert.ok(row.verificationRecord.expiresAt > time);
  release([row.verificationRecord.value]);
  await assert.rejects(checking, AtomicGuardError);
  const rows = await db()
    .select()
    .from(hrTenantDomain)
    .where(eq(hrTenantDomain.hostname, row.hostname));
  assert.equal(rows.filter((item: any) => item.deletedAt === null).length, 1);
  assert.equal(
    rows.find((item: any) => item.deletedAt === null)?.id,
    replacement.id
  );
  assert.equal(
    rows.find((item: any) => item.id === replacement.id)?.status,
    'pending'
  );
  await command(replacement, 'remove', adminB);
});

test('concurrent reclamation has one winner and one expired tombstone', async () => {
  const row = await add('reclaim-race.example.com');
  time += DOMAIN_CHALLENGE_TTL_MS + 1;
  const results = await Promise.allSettled([
    add(row.hostname, adminA),
    add(row.hostname, adminB),
  ]);
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1
  );
  assert.equal(
    results.filter((result) => result.status === 'rejected').length,
    1
  );
  const rows = await db()
    .select()
    .from(hrTenantDomain)
    .where(eq(hrTenantDomain.hostname, row.hostname));
  assert.equal(rows.filter((item: any) => item.deletedAt === null).length, 1);
  assert.equal(rows.filter((item: any) => item.deletedAt !== null).length, 1);
  const winner = results.find((result) => result.status === 'fulfilled');
  if (winner?.status === 'fulfilled')
    await command(
      winner.value,
      'remove',
      winner.value.companyId === adminA.companyId ? adminA : adminB
    );
});

test('failed claimant capacity guard rolls back the expired reservation release and its audit', async () => {
  const original = await add('reclaim-rollback.example.com');
  const fillers: TenantDomain[] = [];
  const count = (await service.listTenantDomains(adminB)).items.length;
  try {
    for (let index = count; index < DOMAIN_LIMIT_PER_COMPANY; index++)
      fillers.push(await add(`reclaim-capacity-${index}.example.com`, adminB));
    time += DOMAIN_CHALLENGE_TTL_MS + 1;
    const before = await db()
      .select()
      .from(hrTenantDomain)
      .where(eq(hrTenantDomain.id, original.id));
    const auditBefore = await db()
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.entityId, original.id));
    await assert.rejects(add(original.hostname, adminB), AtomicGuardError);
    assert.deepEqual(
      await db()
        .select()
        .from(hrTenantDomain)
        .where(eq(hrTenantDomain.id, original.id)),
      before
    );
    assert.deepEqual(
      await db()
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.entityId, original.id)),
      auditBefore
    );
  } finally {
    for (const row of fillers) await command(row, 'remove', adminB);
    await command(original, 'remove');
  }
});
