// Dev aid (not a test): dump the accessibility tree of pages for an actor.
//   EXPLORE_STATE=work/e2e/explore-x.json node e2e/support/explore.mjs <suite> <role|loner> '/zh/hr?companyId={c}&tab=people' ...
// Create a state file first:
//   E2E_SEED_OUT=work/e2e/explore-x.json pnpm exec tsx e2e/support/with-e2e-env.ts node --import tsx e2e/support/seed.ts x
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const st = JSON.parse(
  readFileSync(process.env.EXPLORE_STATE || 'work/e2e/state.json', 'utf8')
);
const [suite, role, ...paths] = process.argv.slice(2);
const s = st.suites[suite];
const actor = role === 'loner' ? st.loner : s.actors[role];
const b = await chromium.launch();
const ctx = await b.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Singapore',
  viewport: { width: 1400, height: 900 },
});
await ctx.addCookies(actor.cookies);
const p = await ctx.newPage();
for (const path of paths) {
  await p.goto(st.origin + path.replaceAll('{c}', s?.companyId), {
    waitUntil: 'networkidle',
    timeout: 120000,
  });
  await p.waitForTimeout(1000);
  console.log('=====', path, '->', p.url());
  console.log(
    (
      await p.locator('main').or(p.locator('body')).first().ariaSnapshot()
    ).slice(0, +process.env.MAX || 8000)
  );
}
await b.close();
