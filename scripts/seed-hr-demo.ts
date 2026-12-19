/** Local development only: creates a NEW clearly fictional company, never overwrites business records. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

import {
  hrApplication,
  hrAssignment,
  hrCompany,
  hrPerson,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '../src/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '../src/config/db/hr-operations-schema';
import { user } from '../src/config/db/schema';
import { db } from '../src/core/db';
import { atomic } from '../src/core/db/atomic';
import { createCompany } from '../src/modules/hr/core';

if (
  !['sqlite', 'turso'].includes(process.env.DATABASE_PROVIDER || 'sqlite') ||
  !process.env.DATABASE_URL?.startsWith('file:')
)
  throw new Error('Demo seeding requires a local SQLite file.');
const args = process.argv.slice(2);
const owner = args[args.indexOf('--owner') + 1];
if (
  !args.includes('--owner') ||
  !owner ||
  process.env.NODE_ENV === 'production'
)
  throw new Error('Local only. Supply --owner <existing user ID>.');
const [account] = await db()
  .select({ id: user.id })
  .from(user)
  .where(eq(user.id, owner))
  .limit(1);
if (!account) throw new Error('Owner account does not exist.');
const created = await createCompany(owner, {
  name: 'DEMO · 500 人演示工地 / Fictional workforce',
});
const [company] = await db()
  .select()
  .from(hrCompany)
  .where(eq(hrCompany.id, created.id))
  .limit(1);
const now = Date.now(),
  id = () => randomUUID();
const meta = () => ({
  id: id(),
  companyId: company.id,
  createdAt: now,
  updatedAt: now,
  version: 1,
});
const opmeta = () => ({ ...meta(), createdBy: owner });
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore',
}).format(new Date());
const shift = (days: number) =>
  new Date(Date.parse(today + 'T00:00:00Z') + days * 86400000)
    .toISOString()
    .slice(0, 10);
const month = (offset: number) => {
  const d = new Date(today + 'T00:00:00Z');
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 7);
};
const people: (typeof hrPerson.$inferInsert)[] = [],
  applications: (typeof hrApplication.$inferInsert)[] = [],
  records: (typeof hrRecord.$inferInsert)[] = [];
const assignments: (typeof hrAssignment.$inferInsert)[] = [],
  times: (typeof hrTimesheet.$inferInsert)[] = [],
  timeline: (typeof hrTimeline.$inferInsert)[] = [],
  tasks: (typeof hrTask.$inferInsert)[] = [];
const payrolls: (typeof hrPayroll.$inferInsert)[] = [],
  advances: (typeof hrAdvance.$inferInsert)[] = [],
  allocations: (typeof hrAllocation.$inferInsert)[] = [],
  payments: (typeof hrPayment.$inferInsert)[] = [];
const sites = Array.from({ length: 12 }, (_, i) => ({
  ...meta(),
  name: `DEMO 工地 ${String(i + 1).padStart(2, '0')}`,
  address: `Fictional construction area ${i + 1}`,
  foremanUserId: owner,
}));
const tags = ['铁工', '木工', '电工', '焊工', '机修', '待上岗'].map((name) => ({
  ...meta(),
  name,
  nameKey: name.toLowerCase(),
  description: 'DEMO synthetic category',
}));
const personTags: (typeof hrPersonTag.$inferInsert)[] = [];
const names = [
  '王明',
  '陈伟',
  '李强',
  'NGUYEN VAN AN',
  'TRAN VAN BINH',
  'SOMCHAI',
  'ARIF RAHMAN',
  'RAJ KUMAR',
  'AUNG KYAW',
  'AHMAD',
];
const countries = [
  'CHINA',
  'CHINA',
  'CHINA',
  'VIETNAM',
  'VIETNAM',
  'THAILAND',
  'INDONESIA',
  'INDIA',
  'MYANMAR',
  'MALAYSIA',
];
const event = (
  personId: string,
  sourceType: string,
  sourceId: string,
  eventType: string,
  occurredOn: string,
  category = 'finance'
) =>
  timeline.push({
    id: id(),
    companyId: company.id,
    personId,
    sourceType,
    sourceId,
    eventType,
    occurredOn,
    category,
    title: '[DEMO] fictional event',
    sensitivity: category,
    actorUserId: owner,
    createdAt: now,
  });
for (let i = 0; i < 500; i++) {
  const p = {
    ...opmeta(),
    fullName: `${names[i % names.length]} · DEMO ${String(i + 1).padStart(3, '0')}`,
    personnelCode: `DEMO-${String(i + 1).padStart(4, '0')}`,
    nationality: countries[i % countries.length],
    gender: 'male',
    dob: '1990-01-01',
    passportNumber: `DEMO-P-${i + 1}`,
    fin: `DEMO-F-${i + 1}`,
    passportExpiry: shift(((i * 17) % 440) - 40),
    occupation: tags[i % 5].name,
    status: i < 80 ? 'prospect' : 'active',
    origin: 'manual',
    detailsJson: JSON.stringify({
      demo: true,
      note: 'Entirely fictional; not usable for MOM submission',
    }),
  };
  people.push(p);
  const a = {
    ...opmeta(),
    personId: p.id,
    employerName: company.name,
    status: i < 80 ? 'ipa_approved' : 'issued',
    type: 'new',
    origin: 'manual',
    reference: `DEMO-APP-${i + 1}`,
    ipaExpiry: shift((i % 75) - 15),
    issuedOn: i < 80 ? null : shift(-90),
    permitExpiry: i < 80 ? null : shift(((i * 7) % 250) - 30),
    notes: 'Fictional demonstration. No official application exists.',
  };
  applications.push(a);
  event(
    p.id,
    'application',
    a.id,
    i < 80 ? 'application.save' : 'application.transition',
    shift(-90),
    'application'
  );
  for (const [index, kind] of ['certificate', 'insurance'].entries())
    records.push({
      ...meta(),
      personId: p.id,
      kind,
      title: `[DEMO] ${kind === 'certificate' ? '安全培训证书' : '医疗保险'}`,
      startOn: shift(-365),
      endOn: shift(((i * 13 + index * 31) % 300) - 30),
      reference: `DEMO-${kind}-${i + 1}`,
    });
  if (i % 3 === 0)
    tasks.push({
      ...meta(),
      personId: p.id,
      applicationId: a.id,
      title: '[DEMO] 核对资料 / Review documents',
      dueOn: shift((i % 18) - 6),
      status: 'todo',
      assigneeUserId: owner,
    });
  personTags.push({
    id: id(),
    companyId: company.id,
    personId: p.id,
    tagId: tags[i % 5].id,
    active: true,
    createdAt: now,
    updatedAt: now,
    createdBy: owner,
    updatedBy: owner,
  });
  for (let n = 0; n < 2; n++)
    assignments.push({
      ...meta(),
      personId: p.id,
      siteId: sites[(i + n) % 12].id,
      foremanUserId: owner,
      startOn: shift(-100),
      endOn: shift(100),
      notes: 'DEMO multi-site assignment',
    });
  for (let n = 0; n < 12; n++)
    times.push({
      ...opmeta(),
      personId: p.id,
      siteId: sites[(i + (n % 2)) % 12].id,
      date: shift(-Math.floor(n / 2)),
      startTime: n % 2 ? '13:00' : '08:00',
      endTime: n % 2 ? '17:00' : '12:00',
      normalMinutes: 240,
      otMinutes: 0,
      breakMinutes: 0,
      status: n < 4 ? 'submitted' : 'approved',
      source: 'manual',
      remark: 'DEMO · fictional split shift',
      submittedBy: owner,
      reviewedBy: n < 4 ? null : owner,
    });
  const advance =
    i < 200
      ? {
          ...opmeta(),
          personId: p.id,
          amountCents: 50000,
          allocatedCents: 0,
          refundedCents: 0,
          occurredOn: shift(-80),
          disbursedOn: shift(-80),
          reason: '[DEMO] 生活预支',
          status: 'disbursed',
          currency: 'SGD',
        }
      : null;
  if (advance) {
    advances.push(advance);
    payments.push({
      ...opmeta(),
      personId: p.id,
      advanceId: advance.id,
      kind: 'advance',
      amountCents: 50000,
      paidOn: shift(-80),
      method: 'cash',
      reference: `DEMO-ADV-${i + 1}`,
    });
    event(p.id, 'advance', advance.id, 'advance.disburse', shift(-80));
  }
  for (let n = 0; n < 3; n++) {
    const payrollId = id(),
      period = month(n - 2),
      isDraft = n === 2;
    const amount =
      advance && (n < 2 || i % 3 === 0) ? (n === 2 ? 10000 : 20000) : 0;
    const allocation =
      amount && advance
        ? {
            ...opmeta(),
            personId: p.id,
            payrollId,
            advanceId: advance.id,
            amountCents: amount,
            status: isDraft ? 'reserved' : 'settled',
          }
        : null;
    if (allocation && advance) {
      allocations.push(allocation);
      advance.allocatedCents += amount;
    }
    const lines = [
      { type: 'earning', label: '[DEMO] 基本工资', amountCents: 240000 },
      { type: 'earning', label: '[DEMO] 津贴', amountCents: 20000 },
      { type: 'deduction', label: '[DEMO] 住宿', amountCents: 10000 },
    ];
    const net = 250000 - amount,
      paid = isDraft
        ? 0
        : n === 0
          ? net
          : i % 4 === 0
            ? 0
            : i % 4 === 1
              ? Math.floor(net / 2)
              : net;
    const snapshot = {
      person: {
        id: p.id,
        fullName: p.fullName,
        personnelCode: p.personnelCode,
      },
      company: { id: company.id, name: company.name, uen: company.uen },
      payrollId,
      period,
      currency: 'SGD',
      lines,
      grossCents: 260000,
      otherDeductionsCents: 10000,
      allocatedCents: amount,
      netCents: net,
      allocations: allocation
        ? [{ id: allocation.id, advanceId: advance!.id, amountCents: amount }]
        : [],
      reviewedAt: now,
      reviewedBy: owner,
    };
    payrolls.push({
      ...opmeta(),
      id: payrollId,
      personId: p.id,
      period,
      grossCents: 260000,
      otherDeductionsCents: 10000,
      allocatedCents: amount,
      paidCents: paid,
      currency: 'SGD',
      status: isDraft ? 'draft' : 'approved',
      notes: '[DEMO] Synthetic payroll; no real payments or legal calculation',
      linesJson: JSON.stringify(lines),
      snapshotJson: isDraft ? null : JSON.stringify(snapshot),
      reviewedBy: isDraft ? null : owner,
      reviewedAt: isDraft ? null : now,
      ruleReviewNote: 'DEMO only; not statutory calculation',
    });
    event(
      p.id,
      'payroll',
      payrollId,
      isDraft ? 'payroll.create' : 'payroll.approve',
      period + '-28'
    );
    if (paid) {
      const payment = {
        ...opmeta(),
        personId: p.id,
        payrollId,
        kind: 'payroll',
        amountCents: paid,
        paidOn: period + '-28',
        method: 'bank',
        reference: `DEMO-PAY-${i + 1}-${n}`,
      };
      payments.push(payment);
      event(p.id, 'payment', payment.id, 'payment.create', payment.paidOn);
    }
  }
}
const batches: [any, any[]][] = [
  [hrPerson, people],
  [hrSite, sites],
  [hrTag, tags],
  [hrPersonTag, personTags],
  [hrApplication, applications],
  [hrRecord, records],
  [hrTask, tasks],
  [hrAssignment, assignments],
  [hrTimesheet, times],
  [hrAdvance, advances],
  [hrPayroll, payrolls],
  [hrAllocation, allocations],
  [hrPayment, payments],
  [hrTimeline, timeline],
];
for (const [table, rows] of batches)
  for (let start = 0; start < rows.length; start += 50)
    await atomic((q) =>
      rows.slice(start, start + 50).map((row) => q.insert(table).values(row))
    );
console.log(
  JSON.stringify({
    companyId: company.id,
    name: company.name,
    counts: {
      people: people.length,
      sites: sites.length,
      applications: applications.length,
      records: records.length,
      timesheets: times.length,
      payrolls: payrolls.length,
      advances: advances.length,
      allocations: allocations.length,
      payments: payments.length,
      timeline: timeline.length,
    },
  })
);
