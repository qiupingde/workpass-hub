// Run once with a fresh hr-manual-time.setup.ts fixture in page.__qaAll.manual.
// Uses the real manual form, command API, foreman submission and HR approval.
async (page) => {
  const qa = page.__qaAll;
  if (!qa?.state || !qa.manual || !qa.pages.foreman || !qa.pages.hr)
    throw Error('Initialize QA role pages and fresh manual fixture');
  const { state, manual, pages } = qa,
    base = 'http://localhost:3108',
    results = [];
  const assert = {
    equal(a, b, message = 'Values differ') {
      if (a !== b)
        throw Error(
          message + ': ' + JSON.stringify({ actual: a, expected: b })
        );
    },
    ok(v, message = 'Assertion failed') {
      if (!v) throw Error(message);
    },
  };
  const record = (kind, data = {}) =>
    results.push({ kind, result: 'PASS', ...data });
  const p = pages.foreman;
  await p.setViewportSize({ width: 390, height: 844 });
  const article = (site) =>
    p
      .locator('article')
      .filter({ hasText: manual.person.fullName })
      .filter({ hasText: site.name });
  async function submitForm(expectOk = true) {
    const rwait = p.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/command') &&
        r.request().postDataJSON()?.action === 'time.save'
    );
    await p.getByRole('dialog').locator('button[type=submit]').click();
    const r = await rwait;
    const body = await r.json();
    if (expectOk) {
      assert.equal(r.status(), 200, JSON.stringify(body));
      await p.getByRole('dialog').waitFor({ state: 'hidden' });
      const wr = await p.request.get(
        base +
          '/api/hr/workspace?companyId=' +
          state.companyId +
          '&section=time'
      );
      const row = (await wr.json()).data.timesheets.find(
        (x) => x.id === body.data.id
      );
      assert.equal(row.personId, manual.person.id);
      return row;
    }
    assert.ok(r.status() >= 400);
    return body;
  }
  async function entry(site, date, start, end, hours, expectOk = true) {
    await p.locator('input[type=date]').fill(date);
    await article(site)
      .getByRole('button', { name: /记工时|加时段/ })
      .click();
    const d = p.getByRole('dialog');
    await d.locator('input[name=startTime]').fill(start);
    await d.locator('input[name=endTime]').fill(end);
    await d.locator('input[name=normalHours]').fill(String(hours));
    return submitForm(expectOk);
  }
  const first = await entry(manual.sites[0], '2026-10-15', '08:00', '12:00', 4);
  assert.equal(first.source, 'manual');
  record('manual-clock-in-out', {
    start: first.startTime,
    end: first.endTime,
    source: first.source,
  });
  await article(manual.sites[0])
    .getByRole('button', { name: '编辑', exact: true })
    .click();
  await p.getByRole('dialog').locator('input[name=endTime]').fill('13:00');
  await p.getByRole('dialog').locator('input[name=normalHours]').fill('5');
  const updated = await submitForm();
  assert.equal(updated.id, first.id);
  assert.equal(updated.endTime, '13:00');
  record('manual-checkout-correction', { end: updated.endTime });
  const second = await entry(
    manual.sites[1],
    '2026-10-15',
    '13:00',
    '17:00',
    4
  );
  record('same-day-two-sites', { first: first.id, second: second.id });
  await entry(manual.sites[1], '2026-10-15', '12:00', '16:00', 4, false);
  record('overlapping-time-rejected');
  await p.keyboard.press('Escape');
  await p.getByRole('dialog').waitFor({ state: 'hidden' });
  const aggregate = await entry(manual.sites[0], '2026-10-16', '', '', 8);
  assert.equal(aggregate.startTime, null);
  assert.equal(aggregate.normalMinutes, 480);
  record('manual-aggregate-without-punch');
  await p.locator('input[type=date]').fill('2026-10-15');
  const wait = p.waitForResponse(
    (r) =>
      r.url().endsWith('/api/hr/command') &&
      r.request().postDataJSON()?.action === 'time.submit'
  );
  await article(manual.sites[0])
    .getByRole('button', { name: '提交审核', exact: true })
    .click();
  const submitted = await (await wait).json();
  assert.ok(submitted.data.id);
  record('manual-submit-for-hr');
  const hr = pages.hr;
  await hr.getByRole('button', { name: '工时管理', exact: true }).click();
  await hr
    .getByRole('textbox', { name: '搜索当前列表…', exact: true })
    .fill(manual.person.fullName);
  const row = hr
    .getByRole('row')
    .filter({ hasText: manual.person.fullName })
    .filter({ hasText: manual.sites[0].name })
    .filter({ hasText: '2026-10-15' });
  await row.getByRole('button', { name: '审核通过', exact: true }).waitFor();
  await hr
    .getByRole('textbox', { name: '搜索当前列表…', exact: true })
    .fill(manual.sites[0].name.toLowerCase());
  await row.getByRole('button', { name: '审核通过', exact: true }).waitFor();
  record('time-search-by-worker-and-site');
  const approved = hr.waitForResponse(
    (r) =>
      r.url().endsWith('/api/hr/command') &&
      r.request().postDataJSON()?.action === 'time.approve'
  );
  await row.getByRole('button', { name: '审核通过', exact: true }).click();
  const a = await (await approved).json();
  assert.ok(a.data.id);
  record('manual-hr-approval');
  await p.reload();
  await article(manual.sites[0]).getByText('已审核', { exact: true }).waitFor();
  assert.equal(
    await article(manual.sites[0])
      .getByRole('button', { name: '编辑', exact: true })
      .count(),
    0
  );
  record('approved-time-locked-for-foreman');
  const measure = await p.evaluate(() => ({
    width: innerWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.ok(measure.scroll <= measure.width);
  record('mobile-manual-time-layout', measure);
  if (qa.outputDir)
    await p.screenshot({ path: qa.outputDir + '/manual-mobile-complete.png' });
  return { result: 'PASS', results };
}
