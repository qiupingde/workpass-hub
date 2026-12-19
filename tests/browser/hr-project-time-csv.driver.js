import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { checkProjectTimeFilters } from './hr-project-time-filters.driver.js';
import { checkProjectTimePerson } from './hr-project-time-person.driver.js';

export async function checkProjectTimeCsv(page, fixture) {
  await checkProjectTimeFilters(page, fixture);
  const toggle = page.getByRole('button', {
    name: '项目工时汇总',
    exact: true,
  });
  const panel = page.locator('section').filter({ has: toggle }).last();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: '导出工时 CSV', exact: true }).click(),
  ]);
  assert.match(
    download.suggestedFilename(),
    /^project-time-2025-03-01-2025-03-01\.csv$/
  );
  const contents = await readFile(await download.path(), 'utf8');
  assert.ok(contents.startsWith('\ufeff'));
  assert.match(contents, /仅工时数量，不是工资或成本/);
  assert.match(
    contents,
    /"2025-03-01","2025-03-01","Synthetic worker","Quantity site A"/
  );
  assert.match(contents, /项目小计/);
  assert.match(contents, /工作组小计/);
  assert.match(contents, /工作小计/);
  assert.match(contents, /Synthetic worker/);
  assert.match(contents, /"60","0"/);
  if (fixture.screenshot)
    await page.screenshot({ path: fixture.screenshot, fullPage: true });
  return {
    matchingMinutes: 60,
    filterMetadata: true,
    hierarchySubtotals: true,
    download: true,
  };
}

export async function checkLegacyCsvDisabled(page, fixture) {
  await checkProjectTimePerson(page, {
    ...fixture,
    date: '2025-03-01',
    personName: 'Synthetic worker',
    personnelCode: '',
    simulateOldServer: true,
  });
  assert.equal(
    await page
      .getByRole('button', { name: '导出工时 CSV', exact: true })
      .isDisabled(),
    true
  );
}
