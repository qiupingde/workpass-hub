// Issues employee-number (工号) logins for the isolated QA Android companies created by
// seed-local.mjs and writes the private instrumentation arguments the Live tests use.
// It never uses public sign-up: every login is issued by the company admin through
// /api/hr/employee-access (action configure/issue/reset), exactly like the HR console.
// Versions are read from the local QA SQLite file (read-only); all writes go through the API.
//
// From the repository root (local QA service on http://127.0.0.1:3108 only):
//   node mobile/android/qa/seed-tenant-logins.mjs                  # idempotent setup
//   node mobile/android/qa/seed-tenant-logins.mjs --reset-initial  # fresh one-time password for WK-3003
//
// Outputs (gitignored under /work, never share):
//   work/qa-2026-10-26/android-private-state.json  (state.tenant)
//   work/e2e-android/live-args.json                 (extra `am instrument -e` args for run-live.mjs)
//
// Fixture shape follows the business-journey fixture the Live tests were written against
// (tests/manual/setup-project-time-http.ts): company code JOURNEY2026, worker WK-1001,
// second worker WK-2002, supervisor SUP-1001, HR-1001; plus finance/admin/caseworker.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const base = 'http://127.0.0.1:3108';
const dbPath = 'work/e2e-android/android.db';
const statePath = 'work/qa-2026-10-26/android-private-state.json';
const argsPath = 'work/e2e-android/live-args.json';
const state = JSON.parse(readFileSync(statePath, 'utf8'));
assert.ok(state.ready, 'Run seed-local.mjs first');
state.tenant ??= { people: {} };
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));

const sql = (query, ...params) => {
  for (const p of params)
    assert.match(String(p), /^[\w-]+$/, 'unsafe SQL param');
  let i = 0;
  const text = query.replace(/\?/g, () => `'${params[i++]}'`);
  const out = execFileSync('sqlite3', ['-readonly', '-json', dbPath, text], {
    encoding: 'utf8',
  });
  return out.trim() ? JSON.parse(out) : [];
};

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
  const json = await r.json().catch(() => ({}));
  if (!r.ok || json.code === -1)
    throw Error(`${path}: ${r.status} ${json.message ?? ''}`);
  return {
    data: json.data,
    cookie: r.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; '),
  };
}
const admin = state.accounts.admin.cookie;
const command = async (action, data, companyId) =>
  (await request('/api/hr/command', { companyId, action, data }, admin)).data;
const access = async (action, data, companyId) =>
  (await request('/api/hr/employee-access', { companyId, action, data }, admin))
    .data;

// Never touch anything outside this isolated run.
for (const [id, name] of [
  [state.companyId, state.companyName],
  [state.companyBId, state.companyBName],
]) {
  const company = (await request(`/api/hr/mobile?companyId=${id}`, null, admin))
    .data.company;
  assert.equal(
    company.name,
    name,
    'Refuse to modify a company outside this QA run'
  );
  assert.match(name, /^QA Android [AB] /);
}

async function configureDirectory(companyId, publicCode) {
  const { settings } = (
    await request(`/api/hr/employee-access?companyId=${companyId}`, null, admin)
  ).data;
  if (settings.enabled && settings.publicCode === publicCode) return;
  await access(
    'configure',
    { publicCode, enabled: true, version: settings.version },
    companyId
  );
  console.log(`Directory enabled: ${publicCode}`);
}
const codeA = 'JOURNEY2026';
const codeB = `QA-ANDROID-B-${state.runId.toUpperCase()}`.slice(0, 32);
await configureDirectory(state.companyId, codeA);
await configureDirectory(state.companyBId, codeB);

const personRow = (id) =>
  sql(
    'select id, personnel_code code, status, version from hr_person where id=?',
    id
  )[0];

/** Creates (or re-codes and activates) a personnel profile. */
async function ensurePerson(companyId, key, fullName, code, existingId) {
  let id = state.tenant.people[key]?.personId ?? existingId;
  if (!id) {
    id = (
      await command(
        'person.save',
        { fullName, personnelCode: code, status: 'active' },
        companyId
      )
    ).id;
  }
  const row = personRow(id);
  assert.ok(row, `person ${key} missing`);
  if (row.status !== 'active' || row.code !== code)
    await command(
      'person.save',
      { id, version: row.version, status: 'active', personnelCode: code },
      companyId
    );
  state.tenant.people[key] = {
    ...(state.tenant.people[key] || {}),
    personId: id,
    number: code,
    companyId,
  };
  save();
  return id;
}

/** Binds a staff membership to its personnel profile (needed for a 工号 login). */
async function bindMember(companyId, role, personId) {
  const email = state.accounts[role].email;
  const [m] = sql(
    `select m.id, m.role, m.person_id personId, m.version, m.active from hr_membership m join user u on u.id=m.user_id where m.company_id=? and u.email='${email.replace(/'/g, '')}'`,
    companyId
  );
  assert.ok(m, `membership ${role} missing`);
  if (m.personId === personId) return;
  await command(
    'member.save',
    { email, role: m.role, active: true, personId, version: m.version },
    companyId
  );
}

async function issue(companyId, key) {
  const person = state.tenant.people[key];
  const [login] = sql(
    'select employee_number number, requires_password_change rpc, managed_account managed from hr_employee_login where company_id=? and person_id=?',
    companyId,
    person.personId
  );
  if (login) {
    Object.assign(person, {
      number: login.number,
      managed: !!login.managed,
      requiresPasswordChange: !!login.rpc,
    });
    save();
    return null;
  }
  const row = personRow(person.personId);
  const result = await access(
    'issue',
    { personId: person.personId, version: row.version },
    companyId
  );
  Object.assign(person, {
    number: result.employeeNumber,
    managed: !!result.initialPassword,
    requiresPasswordChange: !!result.requiresPasswordChange,
  });
  save();
  console.log(
    `Issued ${result.employeeNumber}${result.initialPassword ? ' (managed account)' : ''}`
  );
  return result.initialPassword;
}

/** Signs in a managed account with its one-time password and sets `password`. */
async function activateManaged(companyId, number, initialPassword, password) {
  const signed = await request('/api/hr/mobile/sign-in', {
    companyId,
    employeeNumber: number,
    password: initialPassword,
  });
  assert.equal(signed.data.requiresPasswordChange, true);
  await request(
    '/api/hr/mobile/change-password',
    { currentPassword: initialPassword, newPassword: password, companyId },
    signed.cookie
  );
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const A = state.companyId;
const B = state.companyBId;
// Existing employee (account `employee`) becomes the journey worker WK-1001.
await ensurePerson(A, 'worker', state.personName, 'WK-1001', state.personId);
await ensurePerson(
  A,
  'worker2',
  'QA 安卓隔离员工乙',
  'WK-2002',
  state.otherPersonId
);
await ensurePerson(A, 'supervisor', 'QA 安卓主管', 'SUP-1001');
await ensurePerson(A, 'hr', 'QA 安卓人事', 'HR-1001');
await ensurePerson(A, 'finance', 'QA 安卓财务', 'FIN-1001');
await ensurePerson(A, 'admin', 'QA 安卓管理员', 'ADM-1001');
await ensurePerson(A, 'caseworker', 'QA 安卓专员', 'CW-1001');
await ensurePerson(A, 'initial', 'QA 安卓新员工丙', 'WK-3003');
// Dedicated account for LiveOwnPasswordQaTest, which changes its own password.
await ensurePerson(A, 'password', 'QA 安卓改密员工丁', 'WK-4004');
await ensurePerson(
  B,
  'workerB',
  state.personBName,
  'QA-ANDROID-B01',
  state.personBId
);

for (const [role, key] of [
  ['foreman', 'supervisor'],
  ['hr', 'hr'],
  ['finance', 'finance'],
  ['admin', 'admin'],
  ['caseworker', 'caseworker'],
])
  await bindMember(A, role, state.tenant.people[key].personId);

for (const key of [
  'worker',
  'supervisor',
  'hr',
  'finance',
  'admin',
  'caseworker',
])
  await issue(A, key);
await issue(B, 'workerB');

// WK-2002 has no prior account: HR's issue creates a managed account that must change
// its one-time password; activate it with the shared QA password.
{
  const initial = await issue(A, 'worker2');
  if (initial) {
    await pause(1100);
    await activateManaged(A, 'WK-2002', initial, state.password);
    state.tenant.people.worker2.requiresPasswordChange = false;
    save();
  }
}
{
  const initial = await issue(A, 'password');
  if (initial) {
    await pause(1100);
    await activateManaged(A, 'WK-4004', initial, state.password);
    state.tenant.people.password.requiresPasswordChange = false;
    save();
  }
}
// LiveOwnPasswordQaTest leaves WK-4004 on its fixed replacement password; put it back.
if (process.argv.includes('--restore-password-account')) {
  const replaced = 'SyntheticChangedPassword2026!';
  await pause(1100);
  const signed = await request('/api/hr/mobile/sign-in', {
    companyId: A,
    employeeNumber: 'WK-4004',
    password: replaced,
  }).catch(() => null);
  if (signed) {
    await request(
      '/api/hr/mobile/change-password',
      { currentPassword: replaced, newPassword: state.password, companyId: A },
      signed.cookie
    );
    console.log('Restored WK-4004 password');
  }
}
// WK-3003 stays in first-login state for the initial-password tests.
{
  const initial = await issue(A, 'initial');
  if (initial) state.tenant.initialPassword = initial;
  if (process.argv.includes('--reset-initial') && !initial) {
    const row = personRow(state.tenant.people.initial.personId);
    const reset = await access(
      'reset',
      {
        personId: row.id,
        version: row.version,
        reason: 'QA Android first-login rehearsal',
      },
      A
    );
    state.tenant.initialPassword = reset.initialPassword;
    console.log('Reset WK-3003 one-time password');
  }
  state.tenant.newPassword ??= `QA-New-${randomBytes(12).toString('hex')}!`;
  if (process.argv.includes('--reset-initial'))
    state.tenant.newPassword = `QA-New-${randomBytes(12).toString('hex')}!`;
  save();
}

// Opt-in: an active employment record for the worker profiles. Claim submission (and other
// employment-scoped checks) require one; seed-local.mjs never created it.
if (process.argv.includes('--employment')) {
  for (const key of ['worker', 'worker2', 'workerB']) {
    const { personId, companyId } = state.tenant.people[key];
    const [active] = sql(
      "select id from hr_employment where company_id=? and person_id=? and status='active'",
      companyId,
      personId
    );
    if (active) continue;
    await command(
      'employment.save',
      {
        personId,
        employerName: 'QA Android synthetic employer',
        startOn: '2026-01-01',
        status: 'active',
      },
      companyId
    );
    console.log(`Employment added: ${state.tenant.people[key].number}`);
  }
}

// Opt-in: LiveContactChangeQaTest asserts WK-1001's phone is not yet its synthetic target
// 81234567, then gets that change approved. Put a synthetic starting number back (HR edit).
if (process.argv.includes('--reset-contact')) {
  const { personId, companyId } = state.tenant.people.worker;
  // A request left pending by an interrupted run blocks the next edit: HR rejects it.
  const pending = (
    await request(
      `/api/hr/profile-change?companyId=${companyId}&scope=pending`,
      null,
      admin
    )
  ).data.items.filter((item) => item.personId === personId);
  for (const item of pending) {
    await request(
      '/api/hr/profile-change',
      {
        companyId,
        action: 'review',
        data: {
          id: item.id,
          version: item.version,
          decision: 'reject',
          reason: 'QA reset: interrupted Android run',
          idempotencyKey: randomUUID(),
          snapshotFingerprint: item.snapshotFingerprint,
        },
      },
      admin
    );
    console.log('Rejected leftover WK-1001 contact request');
  }
  const [row] = sql(
    'select version, phone from hr_person where id=?',
    personId
  );
  if (row.phone === '81234567') {
    await command(
      'person.save',
      { id: personId, version: row.version, phone: '80000001' },
      companyId
    );
    console.log('Reset WK-1001 contact phone');
  }
}

// Opt-in: one plain receipt claim category ("travel", unlimited, SGD) so the generic
// claim-entry tests have a form. Scenario-specific limits/controls are NOT modelled here.
if (process.argv.includes('--claim-category') && !state.tenant.claimCategory) {
  await request(
    '/api/hr/claims',
    {
      companyId: A,
      action: 'policy.publish',
      input: {
        category: 'travel',
        expectedVersion: 0,
        definition: {
          name: 'Synthetic travel',
          currency: 'SGD',
          perClaim: { mode: 'unlimited' },
          monthly: { mode: 'unlimited' },
          yearly: { mode: 'unlimited' },
          prorate: false,
          receiptRequired: false,
          mode: 'receipt',
        },
        operationKey: randomUUID(),
      },
    },
    admin
  );
  state.tenant.claimCategory = 'travel';
  save();
  console.log('Published claim category travel');
}

const n = (key) => state.tenant.people[key].number;
const args = {
  companyCode: codeA,
  companySearch: codeA,
  companyA: A,
  companyB: B,
  secondCompanyId: B,
  secondCompanyName: state.companyBName,
  secondCompanySearch: codeB,
  secondEmployeeNumber: n('workerB'),
  foreignCompanyId: B,
  foreignNumber: n('workerB'),
  foreignPassword: state.password,
  personA: state.personId,
  secondPersonId: state.otherPersonId,
  otherPersonId: state.otherPersonId,
  siteId: state.siteId,
  employeeNumber: n('worker'),
  workerNumber: n('worker'),
  worker: n('worker'),
  otherNumber: n('worker2'),
  otherPassword: state.password,
  sameNumber: n('worker'),
  samePassword: state.password,
  supervisorNumber: n('supervisor'),
  supervisor: n('supervisor'),
  foremanNumber: n('supervisor'),
  reviewerNumber: n('supervisor'),
  hrNumber: n('hr'),
  hr: n('hr'),
  financeNumber: n('finance'),
  adminNumber: n('admin'),
  adminPassword: state.password,
  caseworkerNumber: n('caseworker'),
  initialNumber: n('initial'),
  passwordChangeNumber: n('password'),
  initialPassword: state.tenant.initialPassword,
  newPassword: state.tenant.newPassword,
};
mkdirSync('work/e2e-android', { recursive: true });
writeFileSync(argsPath, JSON.stringify(args, null, 2));
console.log(
  JSON.stringify({
    ready: true,
    companyCode: codeA,
    secondCompanyCode: codeB,
    numbers: Object.fromEntries(
      Object.entries(state.tenant.people).map(([k, v]) => [k, v.number])
    ),
    args: argsPath,
  })
);
