import { eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import type { HrContext } from '@/config/hr/types';

import {
  assertCurrentContext,
  assertPermission,
  HrError,
  permissionGuard,
} from '../core';
import { readProjectCombinedWageSummary } from './combined-wage-summary';
import {
  candidateWageTable,
  candidateWageTriggers,
} from './report-trigger-manifest';
import { salarySummarySupport } from './salary-allocation';
import { summaryPageSchema } from './summary-page';

// This declaration is intentionally not exported by a production schema. The
// backing table exists only after the review-only candidate SQL is installed.
const revisionTable = sqliteTable('hr_project_wage_revision', {
  companyId: text('company_id').primaryKey(),
  epoch: text('epoch')
    .notNull()
    .default(sql`(lower(hex(randomblob(16))))`),
  revision: integer('revision').notNull(),
});
const markerSchema = z
  .object({
    epoch: z.string().regex(/^[0-9a-f]{32}$/),
    revision: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER - 1),
  })
  .strict();
export type CandidateWageMarker = z.infer<typeof markerSchema>;

function candidateOnly() {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE !== '1'
  )
    throw new HrError('Project wage snapshot candidate is unavailable.', 404);
}
async function authorized(ctx: HrContext) {
  const fresh = await salarySummarySupport.authorized(
    await assertCurrentContext(ctx)
  );
  assertPermission(fresh, 'finance.read');
  assertPermission(fresh, 'time.read');
  assertPermission(fresh, 'organization.manage');
  return fresh;
}
// A revision is meaningful only while every reviewed trigger is installed
// with its expected definition. Check schema and marker in the same snapshot.
const expectedTriggers = JSON.stringify(candidateWageTriggers);
function candidateSchemaGuard(ctx: HrContext) {
  return salarySummarySupport.stateGuard(
    ctx,
    sql`exists(select 1 from sqlite_master actual where actual.type='table'
      and actual.name='hr_project_wage_revision' and actual.sql=${candidateWageTable})
      and not exists(select 1 from json_each(${expectedTriggers}) expected where not exists (
        select 1 from sqlite_master actual where actual.type='trigger'
          and actual.name=json_extract(expected.value,'$.name')
          and actual.sql=json_extract(expected.value,'$.sql')
      ))`
  );
}
function markerGuard(ctx: HrContext, marker: CandidateWageMarker) {
  return salarySummarySupport.stateGuard(
    ctx,
    sql`exists(select 1 from ${revisionTable} r where r.company_id=${ctx.companyId} and r.epoch=${marker.epoch} and r.revision=${marker.revision})`
  );
}

/** Test-only opening: initialize an epoch and verify it alongside authority. */
export async function openCandidateWageMarker(
  ctx: HrContext,
  sessionId?: string
) {
  candidateOnly();
  const fresh = await authorized(ctx);
  await atomic((q) => [
    permissionGuard(fresh),
    salarySummarySupport.sessionGuard(fresh, sessionId),
    candidateSchemaGuard(fresh),
    q
      .insert(revisionTable)
      .values({ companyId: fresh.companyId, revision: 0 })
      .onConflictDoNothing(),
  ]);
  const [row] = await db()
    .select({ epoch: revisionTable.epoch, revision: revisionTable.revision })
    .from(revisionTable)
    .where(eq(revisionTable.companyId, fresh.companyId));
  const marker = markerSchema.parse(row);
  await atomic(() => [
    permissionGuard(fresh),
    salarySummarySupport.sessionGuard(fresh, sessionId),
    candidateSchemaGuard(fresh),
    markerGuard(fresh, marker),
  ]);
  return marker;
}

/** Test-only page read. This is not a signed continuation or a complete report. */
export async function readCandidateWagePage(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  candidateOnly();
  const input = z
    .object({
      period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
      page: summaryPageSchema,
      marker: markerSchema,
      coverage: z.literal('gross_v1').optional(),
      labels: z.literal('snapshot_v1').optional(),
    })
    .strict()
    .parse(raw);
  const fresh = await authorized(ctx);
  const result = await readProjectCombinedWageSummary(
    fresh,
    {
      period: input.period,
      page: input.page,
      ...(input.coverage ? { coverage: input.coverage } : {}),
      ...(input.labels ? { labels: input.labels } : {}),
    },
    sessionId
  );
  await atomic(() => [
    permissionGuard(fresh),
    salarySummarySupport.sessionGuard(fresh, sessionId),
    candidateSchemaGuard(fresh),
    markerGuard(fresh, input.marker),
  ]);
  return { marker: input.marker, result };
}
