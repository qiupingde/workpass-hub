// Node replacement for run-local.ps1 (no PowerShell needed). Runs instrumented
// test classes on emulator-5554 against the local QA backend on 127.0.0.1:3108
// seeded by seed-local.mjs + seed-tenant-logins.mjs, and parses AndroidJUnitRunner
// `-r` output strictly per test (1 start, 0 ok, -1 error, -2 failure, -3 ignored, -4 assumption).
//
// From the repository root:
//   node mobile/android/qa/run-live.mjs --all                  # every class (plans expand to ordered phases)
//   node mobile/android/qa/run-live.mjs LiveRolesQaTest Foo#bar
//   options: --locale=en-US  --keep-data  --device=emulator-5554  --out=work/e2e-android/instrumented
//            --args=work/e2e-android/live-args.json  (private extra -e args, written by seed-tenant-logins.mjs)
//            --set=key=value (repeatable; overrides every invocation)  --no-plan  --no-throttle-reset
//            --no-picker-files (skip pushing synthetic upload files to /sdcard/Download)
//            --only-plans (with --all: only classes that have an ordered plan)
//
// Ordered multi-invocation plans (PLANS below) cover phase-based classes: each step is a separate
// `am instrument` process; `keep` force-stops instead of clearing app data, so the next process
// really restarts with the persisted state. Steps can also grant runtime permissions, take the
// service offline (adb reverse removal) or re-issue a one-time password before running.
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const device = opt('device', 'emulator-5554');
const defaultLocale = opt('locale', 'zh-CN');
const keepDataAll = argv.includes('--keep-data');
const usePlans = !argv.includes('--no-plan');
const out = opt('out', 'work/e2e-android/instrumented');
const argsFile = opt('args', 'work/e2e-android/live-args.json');
const PKG = 'com.workpasshub.android';
const APP = `${PKG}.debug`;
const RUNNER = `${APP}.test/androidx.test.runner.AndroidJUnitRunner`;
const DB = 'work/e2e-android/android.db';
const sets = Object.fromEntries(
  argv
    .filter((a) => a.startsWith('--set='))
    .map((a) => {
      const kv = a.slice(6);
      const i = kv.indexOf('=');
      return [kv.slice(0, i), kv.slice(i + 1)];
    })
);

/** Top-level classes whose own body (up to the next top-level class) declares @Test. */
function allClasses() {
  const root = 'mobile/android/app/src/androidTest/java';
  const found = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.kt')) {
        const src = readFileSync(p, 'utf8');
        const pkg = src.match(/^package\s+([\w.]+)/m)?.[1] || PKG;
        const decls = [
          ...src.matchAll(
            /^(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:internal|open|abstract|private)\s+)*class\s+(\w+)/gm
          ),
        ];
        decls.forEach((m, i) => {
          const body = src.slice(m.index, decls[i + 1]?.index ?? src.length);
          if (
            /@Test\b/.test(body) &&
            !/^(?:private|abstract)/.test(
              m[0].replace(/^(@\w+(\([^)]*\))?\s+)*/, '')
            )
          )
            found.push(`${pkg}.${m[1]}`);
        });
      }
    }
  };
  walk(root);
  return [...new Set(found)].sort();
}

const short = (s) => s.replace(`${PKG}.`, '');
const attempt = `r${Date.now().toString(36)}`;

// Locale per class where the assertions are written against one locale's strings.
const LOCALE = {
  'ui.profile.OwnOrganizationDisplayTest': 'en-US',
  'ui.LeaveApproverStatusTest': 'en-US',
  RosterLeaveDisplayQaTest: 'en-US',
  ClaimReceiptOcrUiTest: 'en-US',
};
// Extra per-class args / permissions for single invocations.
const SINGLE = {
  FaceCameraPreviewApi26Test: { grant: ['android.permission.CAMERA'] },
  LiveCameraSmokeTest: {},
};
const step = (method, phase, extra = {}) => ({
  method,
  args: { ...(phase ? { phase } : {}), ...(extra.args || {}) },
  ...extra,
});
const PLANS = {
  ProcessLanguagePersistenceQaTest: [
    step('prepare', 'prepare'),
    step('verify', 'verify', { keep: true, noLocale: true }),
    step('restore', 'restore', { keep: true, noLocale: true }),
  ],
  LiveSessionPersistenceQaTest: [
    step('prepareSession'),
    step('restoreAfterProcessRestart', null, { keep: true }),
    step('signedOutAfterProcessRestart', null, { keep: true }),
    step('prepareServerRevokedSession'),
    step('revokedCookieAfterProcessRestartShowsExpiryAndClearsSession', null, {
      keep: true,
    }),
  ],
  LiveTenantLoginQaTest: [
    step('liveCompanyEmployeeLoginThemeAndRememberedCompany', 'standard'),
    step('liveJoinOtherCompanyReturnsToSearch', 'joinOtherCompany'),
    step('liveDensePayrollAndLeaveDisclosures', 'densePages'),
    step('liveEnglishChineseVisualPages', 'visual'),
    step('liveEightLanguageEmployeePages', 'languages'),
    step('firstPasswordChangeThenEmployeeLogin', 'firstPasswordChange', {
      resetInitial: true,
      argsFrom: { employeeNumber: 'initialNumber' },
    }),
    step('liveNearbySiteDiscoveryReadOnly', 'nearby'),
    step('liveLeaveWorkflowPreviewReadOnly', 'leavePreview'),
  ],
  // Changes its own password: run on the dedicated WK-4004 and restore it afterwards.
  LiveOwnPasswordQaTest: [
    step('employeeCanChangePasswordAndOldCredentialIsRejected', null, {
      seedBefore: ['--restore-password-account'],
      seedAfter: ['--restore-password-account'],
      argsFrom: { employeeNumber: 'passwordChangeNumber' },
    }),
  ],
  // Gets WK-1001's phone changed to 81234567 and approved; reset the synthetic start value first.
  LiveContactChangeQaTest: [
    step('employeeChangeRequiresIndependentApproval', null, {
      seedBefore: ['--reset-contact'],
    }),
  ],
  ConnectionErrorSmokeTest: [
    step('unreachableLocalServiceShowsErrorAndAllowsRetry', null, {
      offline: true,
      restoreAfterMs: 35_000,
      args: { connectionRecovery: 'true' },
    }),
  ],
  LiveCameraCompatibilityQaTest: [
    step('realPermissionDenialKeepsCameraUnavailable', 'deny', {
      args: { cameraQa: 'true' },
    }),
    step('realCameraPreviewCaptureAndRetakeStayLocal', 'preview', {
      args: { cameraQa: 'true' },
      grant: ['android.permission.CAMERA'],
    }),
  ],
};

const selectors = argv.includes('--all')
  ? allClasses().filter(
      (s) => !argv.includes('--only-plans') || PLANS[short(s)]
    )
  : argv
      .filter((a) => !a.startsWith('--'))
      .map((s) => (s.startsWith(PKG) ? s : `${PKG}.${s}`));
if (!selectors.length) throw new Error('No test class given');

const loadState = () =>
  JSON.parse(
    readFileSync('work/qa-2026-10-26/android-private-state.json', 'utf8')
  );
const loadArgs = () =>
  existsSync(argsFile) ? JSON.parse(readFileSync(argsFile, 'utf8')) : {};
let state = loadState();
let fileArgs = loadArgs();
const adb = (...a) =>
  execFileSync('adb', ['-s', device, ...a], { encoding: 'utf8' });
mkdirSync(out, { recursive: true });
adb('reverse', 'tcp:3108', 'tcp:3108');

function parse(text) {
  const tests = new Map();
  let fields = {};
  let stack = '';
  for (const line of text.split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^INSTRUMENTATION_STATUS: (class|test|stack)=(.*)$/))) {
      fields[m[1]] = m[2].trim();
      if (m[1] === 'stack') stack = m[2];
      continue;
    }
    if (stack && !line.startsWith('INSTRUMENTATION_')) {
      stack += '\n' + line;
      continue;
    }
    if ((m = line.match(/^INSTRUMENTATION_STATUS_CODE:\s*(-?\d+)/))) {
      const key = `${fields.class}#${fields.test}`;
      const code = Number(m[1]);
      if (code === 1) tests.set(key, { status: 'started' });
      else
        tests.set(key, {
          status:
            {
              0: 'passed',
              '-1': 'error',
              '-2': 'failed',
              '-3': 'ignored',
              '-4': 'skipped',
            }[code] || `code${code}`,
          message:
            code === 0 ? undefined : (stack || '').split('\n')[0].slice(0, 400),
        });
      fields = {};
      stack = '';
    }
  }
  const crashed = /INSTRUMENTATION_(FAILED|ABORTED)|Process crashed/.test(text);
  return { tests, crashed };
}

/** Local QA DB only: employee-number sign-in buckets (10 per number per 15 min) would
 * otherwise throttle a sequential suite that signs the same worker in dozens of times. */
function resetLoginThrottle() {
  if (argv.includes('--no-throttle-reset')) return;
  try {
    execFileSync('sqlite3', [DB, 'delete from hr_login_throttle;'], {
      stdio: 'ignore',
    });
  } catch {
    console.warn('warn: could not reset hr_login_throttle');
  }
}

// Leave tests submit on `leaveDate` and `leaveDate + 1`; an approved or pending request on either
// day makes the next submission fail with an overlap error. Pick, per invocation, the first pair of
// days (from today + 60) that no pending/approved request of the QA workers touches (read-only DB
// query) and that no earlier invocation of this runner has handed out.
const usedLeaveDays = new Set();
function freeLeaveDate() {
  let busy = new Set();
  try {
    const out = execFileSync(
      'sqlite3',
      [
        '-readonly',
        DB,
        `select start_on, end_on from hr_leave_request where company_id='${state.companyId}' and status in ('pending','approved') and end_on >= date('now')`,
      ],
      { encoding: 'utf8' }
    );
    for (const line of out.split('\n').filter(Boolean)) {
      const [from, to] = line.split('|');
      for (
        let d = new Date(from + 'T00:00:00Z');
        d <= new Date(to + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + 1)
      )
        busy.add(d.toISOString().slice(0, 10));
    }
  } catch {
    console.warn('warn: could not read existing leave dates');
  }
  const day = (offset) =>
    new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  for (let offset = 60; offset < 1000; offset++) {
    const pair = [day(offset), day(offset + 1)];
    if (pair.some((d) => busy.has(d) || usedLeaveDays.has(d))) continue;
    pair.forEach((d) => usedLeaveDays.add(d));
    return pair[0];
  }
  throw new Error('no free leave date in the next 1000 days');
}

function baseExtras() {
  const leaveDate = freeLeaveDate();
  const extras = {
    qa: 'true',
    server: 'http://127.0.0.1:3108',
    email: state.accounts.employee.email,
    password: state.password,
    companyId: state.companyId,
    companyName: state.companyName,
    companyBName: state.companyBName,
    personId: state.personId,
    personName: state.personName,
    siteName: state.siteName,
    allowWrites: 'true',
    camera: 'true',
    cameraEnroll: 'true',
    leaveDate,
    // LiveLeaveInboxJourneyQaTest looks its request up by reason with single{}; a fixed default
    // makes every rerun ambiguous. Unique per invocation (only that test reads `reason`).
    reason: `Synthetic inbox journey ${attempt} ${Date.now().toString(36)}`,
    attempt,
  };
  for (const role of [
    'admin',
    'hr',
    'foreman',
    'employee',
    'finance',
    'caseworker',
  ])
    extras[`${role}Email`] = state.accounts[role].email;
  return { ...extras, ...fileArgs };
}

function runInstrument(remote, { restoreAfterMs } = {}) {
  return new Promise((resolve) => {
    const child = spawn('adb', ['-s', device, 'shell', remote.join(' ')]);
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    const killer = setTimeout(() => child.kill('SIGKILL'), 20 * 60 * 1000);
    const restorer =
      restoreAfterMs &&
      setTimeout(() => {
        try {
          adb('reverse', 'tcp:3108', 'tcp:3108');
        } catch {}
      }, restoreAfterMs);
    child.on('close', (status) => {
      clearTimeout(killer);
      if (restorer) clearTimeout(restorer);
      resolve({ status, text });
    });
  });
}

async function invoke(selector, s = {}) {
  const cls = short(selector.split('#')[0]);
  const target = s.method ? `${selector.split('#')[0]}#${s.method}` : selector;
  const keep = s.keep ?? keepDataAll;
  const seed = (flags) => {
    execFileSync(
      'node',
      ['mobile/android/qa/seed-tenant-logins.mjs', ...flags],
      { stdio: 'ignore' }
    );
    state = loadState();
    fileArgs = loadArgs();
  };
  if (s.resetInitial) seed(['--reset-initial']);
  if (s.seedBefore) seed(s.seedBefore);
  if (keep) adb('shell', 'am', 'force-stop', APP);
  else adb('shell', 'pm', 'clear', APP);
  // pm clear/force-stop remove the old task asynchronously ("Killing ...: remove task"); a new
  // instrumentation started too early is killed with it and reports "Process crashed" with 0 tests.
  await new Promise((r) => setTimeout(r, 2000));
  const locale = opt('locale', null) || LOCALE[cls] || defaultLocale;
  if (!s.noLocale)
    adb(
      'shell',
      'cmd',
      'locale',
      'set-app-locales',
      APP,
      '--user',
      '0',
      '--locales',
      locale
    );
  for (const p of s.grant || SINGLE[cls]?.grant || [])
    adb('shell', 'pm', 'grant', APP, p);
  resetLoginThrottle();
  const extras = { ...baseExtras(), ...(s.args || {}), ...sets, class: target };
  for (const [k, from] of Object.entries(s.argsFrom || {}))
    extras[k] = extras[from];
  const remote = ['am', 'instrument', '-w', '-r'];
  for (const [k, v] of Object.entries(extras)) {
    if (v === undefined || v === null) continue;
    if (String(v).includes("'")) throw new Error('quote in QA argument');
    remote.push('-e', k, `'${v}'`);
  }
  remote.push(RUNNER);
  if (s.offline) adb('reverse', '--remove', 'tcp:3108');
  const started = Date.now();
  let r;
  let retried = false;
  try {
    r = await runInstrument(remote, {
      restoreAfterMs: s.offline ? s.restoreAfterMs : 0,
    });
    // Infrastructure flake only: the process died before any test started. Retry once, recorded.
    if (
      !s.keep &&
      parse(r.text).tests.size === 0 &&
      /Process crashed/.test(r.text)
    ) {
      retried = true;
      adb('shell', 'pm', 'clear', APP);
      await new Promise((res) => setTimeout(res, 3000));
      if (!s.noLocale)
        adb(
          'shell',
          'cmd',
          'locale',
          'set-app-locales',
          APP,
          '--user',
          '0',
          '--locales',
          locale
        );
      for (const p of s.grant || SINGLE[cls]?.grant || [])
        adb('shell', 'pm', 'grant', APP, p);
      r = await runInstrument(remote, {
        restoreAfterMs: s.offline ? s.restoreAfterMs : 0,
      });
    }
  } finally {
    if (s.offline) adb('reverse', 'tcp:3108', 'tcp:3108');
  }
  if (s.seedAfter) seed(s.seedAfter);
  const name = short(target).replace('#', '-');
  writeFileSync(join(out, `${name}.txt`), r.text);
  // Keep the test's own screenshots/reports before the next `pm clear` deletes them.
  try {
    const dir = `/sdcard/Android/data/${APP}/files`;
    const files = adb('shell', 'ls', dir)
      .split(/\s+/)
      .filter((f) => /\.(png|json)$/.test(f));
    if (files.length) {
      mkdirSync(join(out, 'files', name), { recursive: true });
      for (const f of files)
        execFileSync(
          'adb',
          ['-s', device, 'pull', `${dir}/${f}`, join(out, 'files', name, f)],
          { stdio: 'ignore' }
        );
    }
  } catch {}
  const { tests, crashed } = parse(r.text);
  const counts = {};
  for (const t of tests.values())
    counts[t.status] = (counts[t.status] || 0) + 1;
  const row = {
    selector: target,
    phase: s.args?.phase,
    locale,
    attempt,
    seconds: Math.round((Date.now() - started) / 1000),
    retried,
    crashed: crashed || r.status !== 0 || tests.size === 0,
    counts,
    problems: [...tests]
      .filter(([, t]) => t.status !== 'passed')
      .map(([k, t]) => ({ test: k.split('#')[1], ...t })),
  };
  appendFileSync(join(out, 'results.ndjson'), JSON.stringify(row) + '\n');
  console.log(
    `${row.crashed ? 'CRASH' : row.problems.length ? 'ISSUE' : 'PASS '} ${name} ${JSON.stringify(counts)} ${row.seconds}s`
  );
  return row;
}

// Claim/leave upload tests pick synthetic files by name from the Android system picker (its
// Recent / Downloads view). Generate tiny synthetic PNG/PDF files and put them in Download once.
// Order matters: the picker's Recent grid is newest first and the tests tap the file label, which
// is unreachable under the gesture bar at the bottom edge. The images (most used) are touched last
// so they sit in the top row.
const PICKER_FILES = [
  'qa-recheck-claim.pdf',
  'qa-recovery.pdf',
  'qa-upload-one.pdf',
  'qa-upload-two.pdf',
  'qa-upload-three.pdf',
  'qa-claim26.png',
  'qa-receiptB-test.png',
];
function syntheticPng(seed) {
  // 64x64 RGB, solid colour derived from the name; valid PNG via zlib.
  const { deflateSync, crc32 } = zlib;
  const w = 64;
  const raw = Buffer.alloc((w * 3 + 1) * w);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++)
      raw.set(
        [seed % 256, (seed * 7) % 256, (x + y) % 256],
        y * (w * 3 + 1) + 1 + x * 3
      );
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])) >>> 0);
    return Buffer.concat([len, Buffer.from(type), data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(w, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function syntheticPdf(title) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const text = `BT /F1 10 Tf 10 50 Td (Synthetic QA ${title}) Tj ET`;
  objs[3] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  let body = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) body += `${String(o).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}
function ensurePickerFiles() {
  const dir = 'work/e2e-android/picker-files';
  mkdirSync(dir, { recursive: true });
  let present = '';
  try {
    present = execFileSync(
      'adb',
      ['-s', device, 'shell', 'ls', '/sdcard/Download'],
      { encoding: 'utf8' }
    );
  } catch {}
  for (const [i, name] of PICKER_FILES.entries()) {
    if (!present.split(/\s+/).includes(name)) {
      const local = join(dir, name);
      writeFileSync(
        local,
        name.endsWith('.png') ? syntheticPng(i * 53 + 17) : syntheticPdf(name)
      );
      execFileSync(
        'adb',
        ['-s', device, 'push', local, `/sdcard/Download/${name}`],
        { stdio: 'ignore' }
      );
    }
    execFileSync(
      'adb',
      ['-s', device, 'shell', 'touch', `/sdcard/Download/${name}`],
      { stdio: 'ignore' }
    );
    execFileSync(
      'adb',
      [
        '-s',
        device,
        'shell',
        'am',
        'broadcast',
        '-a',
        'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
        '-d',
        `file:///sdcard/Download/${name}`,
      ],
      { stdio: 'ignore' }
    );
    execFileSync('sleep', ['1.1']);
  }
}
if (!argv.includes('--no-picker-files')) ensurePickerFiles();

const summary = [];
for (const selector of selectors) {
  const cls = short(selector);
  const plan = usePlans && !selector.includes('#') ? PLANS[cls] : null;
  if (plan) for (const s of plan) summary.push(await invoke(selector, s));
  else summary.push(await invoke(selector, SINGLE[cls] || {}));
}
const total = {};
for (const row of summary)
  for (const [k, v] of Object.entries(row.counts))
    total[k] = (total[k] || 0) + v;
console.log(
  'TOTAL',
  JSON.stringify(total),
  'invocations',
  summary.length,
  'crashed',
  summary.filter((r) => r.crashed).length
);
