import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const base = 'http://127.0.0.1:3108';
// Run from the repository root. This fixture intentionally supports only the local QA service.
mkdirSync('work/qa-2026-10-26', { recursive: true });
const path = 'work/qa-2026-10-26/android-private-state.json';
const state = existsSync(path)
  ? JSON.parse(readFileSync(path, 'utf8'))
  : {
      runId: Date.now().toString(36),
      password: `QA-${randomBytes(18).toString('hex')}!`,
      accounts: {},
    };
const save = () => writeFileSync(path, JSON.stringify(state, null, 2));
save();
function provision(...args) {
  const out = execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'e2e/support/with-android-env.ts',
      'node',
      '--import',
      'tsx',
      'mobile/android/qa/provision-local.ts',
      ...args,
    ],
    { encoding: 'utf8' }
  );
  return JSON.parse(out.trim().split('\n').pop());
}
async function request(path, body, cookie) {
  const r = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Origin: base,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json();
  if (!r.ok || json.code === -1)
    throw Error(`${path}: ${r.status} ${json.message}`);
  return {
    data: path.startsWith('/api/auth') ? json : json.data,
    cookie: r.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; '),
  };
}
for (const role of [
  'admin',
  'hr',
  'foreman',
  'employee',
  'finance',
  'caseworker',
]) {
  if (state.accounts[role]) continue;
  // No public sign-up: provision the account in the QA database, then sign in.
  const email = `qaandroid-${state.runId}-${role}@example.test`;
  const { userId } = provision(
    'account',
    email,
    `QA Android ${role}`,
    state.password
  );
  const result = await request('/api/auth/sign-in/email', {
    email,
    password: state.password,
  });
  state.accounts[role] = { email, userId, cookie: result.cookie };
  save();
  console.log(`Created QA ${role}`);
}
const command = async (
  action,
  data,
  companyId = state.companyId,
  cookie = state.accounts.admin.cookie
) =>
  (await request('/api/hr/command', { companyId, action, data }, cookie)).data;
if (!state.companyId) {
  state.companyName = `QA Android A ${state.runId}`;
  // Companies are provisioned by the platform, not created through the HR API.
  state.companyId = provision(
    'company',
    state.accounts.admin.userId,
    state.companyName
  ).id;
  save();
}
const checkedCompany = (
  await request(
    `/api/hr/mobile?companyId=${state.companyId}`,
    null,
    state.accounts.admin.cookie
  )
).data.company;
assert.equal(
  checkedCompany.name,
  `QA Android A ${state.runId}`,
  'Refuse to modify a company outside this isolated QA run'
);
if (!state.personId) {
  state.personName = 'QA 安卓员工甲';
  state.personId = (
    await command('person.save', {
      fullName: state.personName,
      personnelCode: 'QA-ANDROID-A01',
    })
  ).id;
  save();
}
if (!state.otherPersonId) {
  state.otherPersonId = (
    await command('person.save', {
      fullName: 'QA 安卓隔离员工乙',
      personnelCode: 'QA-ANDROID-A02',
    })
  ).id;
  save();
}
if (!state.bound) {
  for (const role of ['hr', 'foreman', 'employee', 'finance', 'caseworker'])
    await command('member.save', {
      email: state.accounts[role].email,
      role,
      active: true,
      ...(role === 'employee' ? { personId: state.personId } : {}),
    });
  state.bound = true;
  save();
}
if (!state.siteId) {
  state.siteName = 'QA 安卓测试工地 A';
  state.siteId = (
    await command('site.save', {
      name: state.siteName,
      foremanUserId: state.accounts.foreman.userId,
    })
  ).id;
  save();
}
if (!state.assigned) {
  await command('assignment.save', {
    personId: state.personId,
    siteId: state.siteId,
    foremanUserId: state.accounts.foreman.userId,
    startOn: '2026-01-01',
  });
  state.assigned = true;
  save();
}
state.month = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore',
  year: 'numeric',
  month: '2-digit',
}).format(new Date());
state.today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
if (!state.payrollId) {
  state.payrollId = (
    await command('payroll.create', {
      personId: state.personId,
      period: state.month,
      grossCents: 345678,
      otherDeductionsCents: 12345,
      notes: 'Synthetic QA money only',
      idempotencyKey: randomUUID(),
    })
  ).id;
  save();
}
if (!state.payrollApproved) {
  // Payroll approval is maker-checker: the admin created it, finance approves.
  await command(
    'payroll.approve',
    {
      id: state.payrollId,
      version: 1,
      ruleReviewNote: 'Synthetic QA figures; not real payroll',
    },
    state.companyId,
    state.accounts.finance.cookie
  );
  state.payrollApproved = true;
  save();
}
if (!state.paymentId) {
  state.paymentId = (
    await command('payment.create', {
      payrollId: state.payrollId,
      version: 2,
      amountCents: 111111,
      paidOn: state.today,
      method: 'other',
      reference: 'QA simulation only; no external payment',
      idempotencyKey: randomUUID(),
    })
  ).id;
  save();
}
if (!state.hiddenPayrollId) {
  state.hiddenPayrollId = (
    await command('payroll.create', {
      personId: state.otherPersonId,
      period: state.month,
      grossCents: 99999,
      idempotencyKey: randomUUID(),
    })
  ).id;
  save();
  await command(
    'payroll.approve',
    {
      id: state.hiddenPayrollId,
      version: 1,
      ruleReviewNote: 'Isolation QA only',
    },
    state.companyId,
    state.accounts.finance.cookie
  );
}
if (!state.companyBId) {
  state.companyBName = `QA Android B ${state.runId}`;
  state.companyBId = provision(
    'company',
    state.accounts.admin.userId,
    state.companyBName
  ).id;
  save();
}
const checkedCompanyB = (
  await request(
    `/api/hr/mobile?companyId=${state.companyBId}`,
    null,
    state.accounts.admin.cookie
  )
).data.company;
assert.equal(
  checkedCompanyB.name,
  `QA Android B ${state.runId}`,
  'Refuse to modify a company outside this isolated QA run'
);
if (!state.personBId) {
  state.personBName = 'QA 安卓公司乙本人';
  state.personBId = (
    await command(
      'person.save',
      { fullName: state.personBName, personnelCode: 'QA-ANDROID-B01' },
      state.companyBId
    )
  ).id;
  save();
}
if (!state.boundB) {
  await command(
    'member.save',
    {
      email: state.accounts.employee.email,
      role: 'employee',
      active: true,
      personId: state.personBId,
    },
    state.companyBId
  );
  state.boundB = true;
  save();
}
// The legacy employee payroll DTO is retired: employees must read payroll via
// the published_financial_v4 representation, so this endpoint now answers 409.
const legacyPayroll = await fetch(
  `${base}/api/hr/mobile/payrolls?companyId=${state.companyId}&month=${state.month}`,
  { headers: { Origin: base, Cookie: state.accounts.employee.cookie } }
);
assert.equal(legacyPayroll.status, 409);
assert.equal(
  (await legacyPayroll.json()).reasonCode,
  'payroll_upgrade_required'
);
state.ready = true;
save();
writeFileSync(
  'work/qa-2026-10-26/android-public-state.json',
  JSON.stringify(
    {
      runId: state.runId,
      companyId: state.companyId,
      companyName: state.companyName,
      companyBId: state.companyBId,
      companyBName: state.companyBName,
      personId: state.personId,
      personName: state.personName,
      siteId: state.siteId,
      siteName: state.siteName,
      month: state.month,
      syntheticPayroll: {
        grossCents: 345678,
        deductionsCents: 12345,
        netCents: 333333,
        paidCents: 111111,
        unpaidCents: 222222,
      },
      roles: Object.keys(state.accounts),
    },
    null,
    2
  )
);
console.log(
  JSON.stringify({
    ready: true,
    company: state.companyName,
    companyB: state.companyBName,
    roles: Object.keys(state.accounts),
    syntheticNetCents: 333333,
  })
);
