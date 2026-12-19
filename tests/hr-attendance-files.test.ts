import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd();
const directory = await mkdtemp(join(tmpdir(), 'workpass-attendance-files-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-files-tests',
  VITE_APP_URL: 'http://localhost:3000',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const d1 = process.env.HR_ATTENDANCE_FILES_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership } = await import('../src/config/db/hr-core-schema');
const { hrAttendanceAttachment } =
  await import('../src/config/db/hr-attendance-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const {
  uploadAttendanceAttachment: upload,
  downloadAttendanceAttachment: download,
  readAttendanceForm,
  ATTENDANCE_ATTACHMENT_LIMIT: limit,
} = await import('../src/server/hr/attendance-files');
const { filePath } = await import('../src/server/hr/private-files');
process.chdir(directory);
after(async () => {
  process.chdir(project);
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
const pdf = '%PDF-1.7\nSynthetic attendance evidence only.\n%%EOF';
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);

async function fixture() {
  const ids = Object.fromEntries(
    ['admin', 'worker', 'second', 'finance', 'foreman'].map((k) => [
      k,
      randomUUID(),
    ])
  );
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@attachment.example.test` });
  const company = await createCompany(ids.admin!, {
    name: 'Synthetic attendance attachments',
  });
  const admin = await getContext(ids.admin!, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Evidence worker',
    status: 'active',
  });
  const second = await coreCommand(admin, 'person.save', {
    fullName: 'Second worker',
    status: 'active',
  });
  for (const [key, role, personId] of [
    ['worker', 'employee', person.id],
    ['second', 'employee', second.id],
    ['finance', 'finance', null],
    ['foreman', 'foreman', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[key]}@attachment.example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker!, company.id);
  const secondCtx = await getContext(ids.second!, company.id);
  const finance = await getContext(ids.finance!, company.id);
  const foreman = await getContext(ids.foreman!, company.id);
  const site = await coreCommand(admin, 'site.save', { name: 'Evidence site' });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: ids.foreman,
    startOn: '2035-06-10',
    endOn: '2035-06-20',
  });
  function form(
    overrides: Record<string, string> = {},
    file = new File([pdf], '../evidence.pdf', { type: 'application/pdf' })
  ) {
    const data = new FormData();
    for (const [k, v] of Object.entries({
      companyId: company.id,
      expectedPersonId: person.id,
      businessDate: '2035-06-15',
      purpose: 'correction',
      clientUploadId: randomUUID(),
      ...overrides,
    }))
      data.set(k, v);
    data.set('file', file);
    return data;
  }
  return {
    ids,
    company,
    admin,
    worker,
    second,
    secondCtx,
    person,
    finance,
    foreman,
    form,
  };
}
async function stored(id: string) {
  return (
    await db()
      .select()
      .from(hrAttendanceAttachment)
      .where(eq(hrAttendanceAttachment.id, id))
  )[0]!;
}
async function fileCount() {
  return (await readdir(join(directory, 'data', 'hr-files')).catch(() => []))
    .length;
}

test('staged evidence belongs only to its uploader; downloads have private safe headers', async () => {
  const f = await fixture();
  const other = await fixture();
  const doc = await upload(f.worker, f.form());
  assert.equal(doc.filename, '.._evidence.pdf');
  assert.deepEqual(
    Object.keys(doc).sort(),
    [
      'id',
      'filename',
      'mime',
      'size',
      'sha256',
      'purpose',
      'createdAt',
      'canDownload',
    ].sort()
  );
  const res = await download(f.worker, doc.id);
  assert.equal(await res.text(), pdf);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-disposition')!, /^attachment;/);
  assert.match(res.headers.get('content-security-policy')!, /sandbox/);
  for (const ctx of [f.admin, f.finance, f.foreman, f.secondCtx, other.admin])
    await assert.rejects(download(ctx, doc.id));
});

test('upload checks company/person/date scope and does not grant finance attendance evidence access', async () => {
  const f = await fixture();
  const foreign = await fixture();
  const before = await fileCount();
  await assert.rejects(
    upload(f.worker, f.form({ expectedPersonId: f.second.id }))
  );
  await assert.rejects(
    upload(f.worker, f.form({ companyId: foreign.company.id }))
  );
  await assert.rejects(
    upload(f.admin, f.form({ expectedPersonId: foreign.person.id }))
  );
  await assert.rejects(upload(f.finance, f.form()));
  await assert.rejects(
    upload(f.foreman, f.form({ businessDate: '2035-07-01' }))
  );
  await assert.rejects(
    upload(f.worker, f.form({ businessDate: '2035-02-30' }))
  );
  assert.equal(await fileCount(), before);
  assert.ok((await upload(f.foreman, f.form())).id);
});

test('same upload key and bytes replay once; changed metadata or bytes conflict', async () => {
  const f = await fixture();
  const key = randomUUID();
  const form = () => f.form({ clientUploadId: key });
  const before = await fileCount();
  const first = await upload(f.worker, form());
  const second = await upload(f.worker, form());
  assert.deepEqual(second, first);
  assert.equal(await fileCount(), before + 1);
  await assert.rejects(
    upload(
      f.worker,
      f.form({ clientUploadId: key, businessDate: '2035-06-16' })
    ),
    /different content/
  );
  await assert.rejects(
    upload(
      f.worker,
      f.form(
        { clientUploadId: key },
        new File([pdf + 'change'], '../evidence.pdf', {
          type: 'application/pdf',
        })
      )
    ),
    /different content/
  );
  const own = await upload(f.admin, form());
  assert.notEqual(own.id, first.id); // idempotency keys are uploader scoped
});

test('concurrent identical uploads keep one metadata row and one file', async () => {
  const f = await fixture();
  const clientUploadId = randomUUID();
  const before = await fileCount();
  const [a, b] = await Promise.all([
    upload(f.worker, f.form({ clientUploadId })),
    upload(f.worker, f.form({ clientUploadId })),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceAttachment)
        .where(eq(hrAttendanceAttachment.clientUploadId, clientUploadId))
    ).length,
    1
  );
  assert.equal(await fileCount(), before + 1);
});

test('concurrent different payloads cannot reuse an upload key or leave a losing file', async () => {
  const f = await fixture();
  const clientUploadId = randomUUID();
  const before = await fileCount();
  const outcomes = await Promise.allSettled([
    upload(f.worker, f.form({ clientUploadId })),
    upload(
      f.worker,
      f.form(
        { clientUploadId },
        new File([pdf + 'different'], '../evidence.pdf', {
          type: 'application/pdf',
        })
      )
    ),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((x) => x.status === 'rejected').length, 1);
  assert.equal(await fileCount(), before + 1);
});

test('evidence rejects ambiguous multipart, zero/oversize, forged MIME and PDF as event photo', async () => {
  const f = await fixture();
  const before = await fileCount();
  for (const key of [
    'companyId',
    'expectedPersonId',
    'businessDate',
    'purpose',
    'clientUploadId',
    'file',
  ]) {
    const form = f.form();
    form.append(
      key,
      key === 'file'
        ? new File([pdf], 'second.pdf', { type: 'application/pdf' })
        : String(form.get(key))
    );
    await assert.rejects(upload(f.worker, form), /exactly one/);
  }
  for (const file of [
    new File([], 'empty.pdf', { type: 'application/pdf' }),
    new File([new Uint8Array(limit + 1)], 'large.png', { type: 'image/png' }),
    new File(['<script>bad</script>'], 'fake.pdf', { type: 'application/pdf' }),
    new File(['text'], 'text.txt', { type: 'text/plain' }),
  ])
    await assert.rejects(upload(f.worker, f.form({}, file)));
  await assert.rejects(
    upload(f.worker, f.form({ purpose: 'event_photo' })),
    /file type/
  );
  await assert.rejects(
    upload(
      f.admin,
      f.form(
        { purpose: 'event_photo' },
        new File([png], 'image.png', { type: 'image/png' })
      )
    )
  );
  assert.equal(await fileCount(), before);
  assert.equal(
    (
      await upload(
        f.worker,
        f.form(
          { purpose: 'event_photo' },
          new File([png], 'image.png', { type: 'image/png' })
        )
      )
    ).purpose,
    'event_photo'
  );
});

test('bound evidence requires a real authorized parent, never only a guessed parent ID', async () => {
  const f = await fixture();
  const doc = await upload(f.worker, f.form());
  await db()
    .update(hrAttendanceAttachment)
    .set({ correctionId: randomUUID(), version: 2 })
    .where(eq(hrAttendanceAttachment.id, doc.id));
  for (const ctx of [f.worker, f.admin, f.foreman])
    await assert.rejects(download(ctx, doc.id));
});

test('a stale context cannot read or replay an attachment after revocation or rebinding', async () => {
  const f = await fixture();
  const clientUploadId = randomUUID();
  const doc = await upload(f.worker, f.form({ clientUploadId }));
  await db()
    .update(hrMembership)
    .set({ personId: null })
    .where(eq(hrMembership.id, f.secondCtx.membershipId));
  await db()
    .update(hrMembership)
    .set({ personId: f.second.id })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(download(f.worker, doc.id));
  await assert.rejects(upload(f.worker, f.form({ clientUploadId })));
  await db()
    .update(hrMembership)
    .set({ personId: f.person.id, active: false })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(download(f.worker, doc.id));
});

test('file integrity is checked before returning bytes', async () => {
  const f = await fixture();
  const doc = await upload(f.worker, f.form());
  const row = await stored(doc.id);
  await writeFile(
    filePath(row.storageKey),
    pdf.replace('Synthetic', 'SYNTHETIC')
  );
  await assert.rejects(download(f.worker, doc.id), /integrity/);
});

test('revocation during a slow storage read is detected before returning bytes', async () => {
  const f = await fixture();
  const doc = await upload(f.worker, f.form());
  const runtime = globalThis as any;
  const savedEnv = runtime.__CF_ENV__;
  runtime.__CF_ENV__ = {
    ...savedEnv,
    HR_FILES: {
      get: async () => {
        await db()
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, f.worker.membershipId));
        return {
          arrayBuffer: async () => new TextEncoder().encode(pdf).buffer,
        };
      },
    },
  };
  try {
    await assert.rejects(download(f.worker, doc.id));
  } finally {
    runtime.__CF_ENV__ = savedEnv;
  }
});

test('revocation during object upload rolls back metadata and deletes only its own object', async () => {
  const f = await fixture();
  const objects = new Set<string>();
  const runtime = globalThis as any;
  const savedEnv = runtime.__CF_ENV__;
  const clientUploadId = randomUUID();
  runtime.__CF_ENV__ = {
    ...savedEnv,
    HR_FILES: {
      put: async (key: string) => {
        objects.add(key);
        await db()
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, f.worker.membershipId));
        return { etag: 'synthetic' };
      },
      delete: async (key: string) => {
        objects.delete(key);
      },
    },
  };
  try {
    await assert.rejects(upload(f.worker, f.form({ clientUploadId })));
    assert.equal(objects.size, 0);
    assert.equal(
      (
        await db()
          .select()
          .from(hrAttendanceAttachment)
          .where(eq(hrAttendanceAttachment.clientUploadId, clientUploadId))
      ).length,
      0
    );
  } finally {
    runtime.__CF_ENV__ = savedEnv;
  }
});

test('request streaming cap and content type are enforced independently of file metadata', async () => {
  await assert.rejects(
    readAttendanceForm(
      new Request('http://localhost/upload', { method: 'POST', body: 'plain' })
    ),
    /multipart/
  );
  await assert.rejects(
    readAttendanceForm(
      new Request('http://localhost/upload', {
        method: 'POST',
        body: new Uint8Array(limit + 64 * 1024 + 1),
        headers: { 'content-type': 'multipart/form-data; boundary=test' },
      })
    ),
    /too large/
  );
  const f = await fixture();
  const parsed = await readAttendanceForm(
    new Request('http://localhost/upload', { method: 'POST', body: f.form() })
  );
  assert.equal(parsed.get('businessDate'), '2035-06-15');
});
