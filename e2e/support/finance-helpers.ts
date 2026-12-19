// Server-side prerequisites for the finance e2e specs (people, approved
// legacy payrolls). The flows under test still go through the UI; this only
// creates records other specs already cover through the UI.
//
//   E2E_FIN_IN='{"companyId":..,"adminId":..,"people":[..]}' E2E_FIN_OUT=out.json \
//     node --import tsx e2e/support/finance-helpers.ts
//
// From a spec: `financeSeed(suite, { people: [...] })`.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';

import { E2E_DIR, e2eEnv } from './env';

/**
 * Navigate and wait for `ready`. The shared e2e SQLite file can briefly
 * answer SQLITE_BUSY while other suites seed in parallel, which shows the
 * page's load-error state; a reload absorbs that, a real failure persists.
 */
export async function gotoReady(
  page: Page,
  url: string,
  ready: (page: Page) => Locator,
  attempts = 3
) {
  for (let attempt = 1; ; attempt++) {
    await page.goto(url);
    try {
      await expect(ready(page)).toBeVisible({
        timeout: attempt < attempts ? 10_000 : 15_000,
      });
      return;
    } catch (e) {
      if (attempt >= attempts) throw e;
    }
  }
}

export type PersonSpec = {
  fullName: string;
  personnelCode?: string;
  passportNumber?: string;
  fin?: string;
  /** Confirmed employment covering these dates (source payroll needs it). */
  employment?: { startOn: string; endOn: string; status?: string };
  /** Create an approved legacy payroll for this person (gross, SGD cents). */
  approvedPayroll?: { period: string; grossCents: number; label?: string };
  /** Create a legacy payroll draft (by a hidden independent maker). */
  draftPayroll?: { period: string; grossCents: number; label?: string };
};
export type FinanceSeedInput = {
  companyId: string;
  adminId: string;
  people?: PersonSpec[];
};
export type FinanceSeedOutput = {
  people: Array<{ id: string; fullName: string; payrollId?: string }>;
};

/** Run the seeding in a child process with the isolated e2e env. */
export function financeSeed(
  suite: { companyId: string; actors: { admin: { id: string } } },
  spec: Omit<FinanceSeedInput, 'companyId' | 'adminId'>
): FinanceSeedOutput {
  const out = `${E2E_DIR}/suites/fin-${process.pid}-${Date.now()}.json`;
  const input: FinanceSeedInput = {
    companyId: suite.companyId,
    adminId: suite.actors.admin.id,
    ...spec,
  };
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'e2e/support/finance-helpers.ts'],
        {
          env: {
            ...process.env,
            ...e2eEnv,
            E2E_FIN_IN: JSON.stringify(input),
            E2E_FIN_OUT: out,
          },
          stdio: 'pipe',
        }
      );
      return JSON.parse(readFileSync(out, 'utf8'));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function main() {
  const input: FinanceSeedInput = JSON.parse(process.env.E2E_FIN_IN!);
  const { envConfigs } = await import('../../src/config');
  if (!envConfigs.database_url.startsWith('file:work/e2e/'))
    throw new Error('Refusing to seed anything except the isolated e2e DB');
  const { coreCommand, getContext } = await import('../../src/modules/hr/core');
  const { operationsCommand } = await import('../../src/modules/hr/operations');
  const { independentChecker } =
    await import('../../tests/helpers/hr-independent-checker');
  const admin = await getContext(input.adminId, input.companyId);
  let maker: Awaited<ReturnType<typeof independentChecker>> | undefined;
  const people: FinanceSeedOutput['people'] = [];
  for (const spec of input.people ?? []) {
    const person = await coreCommand(admin, 'person.save', {
      fullName: spec.fullName,
      ...(spec.personnelCode ? { personnelCode: spec.personnelCode } : {}),
      ...(spec.passportNumber ? { passportNumber: spec.passportNumber } : {}),
      ...(spec.fin ? { fin: spec.fin } : {}),
    });
    const row: FinanceSeedOutput['people'][number] = {
      id: person.id,
      fullName: spec.fullName,
    };
    if (spec.employment)
      await coreCommand(admin, 'employment.save', {
        personId: person.id,
        employerName: 'E2E employer',
        startOn: spec.employment.startOn,
        endOn: spec.employment.endOn,
        status: spec.employment.status ?? 'ended',
      });
    const payroll = spec.approvedPayroll ?? spec.draftPayroll;
    if (payroll) {
      // Legacy payroll approval is maker-checker: an extra admin drafts it.
      maker ??= await independentChecker(admin);
      const p = await operationsCommand(maker, 'payroll.create', {
        personId: person.id,
        period: payroll.period,
        lines: [
          {
            type: 'earning',
            label: payroll.label ?? 'Basic salary',
            amountCents: payroll.grossCents,
          },
        ],
        notes: 'E2E fixture',
        idempotencyKey: 'e2e-' + randomUUID(),
      });
      if (spec.approvedPayroll)
        await operationsCommand(admin, 'payroll.approve', {
          id: p.id,
          version: 1,
          ruleReviewNote: 'E2E fixture review',
        });
      row.payrollId = p.id;
    }
    people.push(row);
  }
  writeFileSync(process.env.E2E_FIN_OUT!, JSON.stringify({ people }), {
    mode: 0o600,
  });
  process.exit(0);
}

if (process.env.E2E_FIN_IN)
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
