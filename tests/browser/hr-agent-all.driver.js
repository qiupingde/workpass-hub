// Opt-in Playwright MCP callback. Supply page.__qaAll.state from the private QA fixture JSON.
// No mocked frontend, API responses or confirmation calls: every target action uses the actual button.
async (page) => {
  const qa = page.__qaAll;
  if (!qa?.state)
    throw Error(
      'Initialize page.__qaAll.state from work/browser-all/state.json first.'
    );
  qa.pages ??= {};
  qa.contexts ??= [];
  qa.results ??= [];
  qa.errors ??= [];
  const outputDir = qa.outputDir || 'work/browser-all/screenshots';
  if (!Object.keys(qa.pages).length)
    for (const actor of qa.state.actors.filter((a) => a.role !== 'newmember')) {
      const context = await page
        .context()
        .browser()
        .newContext({ viewport: { width: 1440, height: 1000 } });
      await context.addCookies(actor.cookies);
      const p = await context.newPage();
      qa.contexts.push(context);
      qa.pages[actor.role] = p;
      await p.goto('http://localhost:3108/zh/hr');
      await p.getByRole('button', { name: 'AI 助手', exact: true }).waitFor();
      const w = await p.evaluate(
        async (id) =>
          (await (await fetch('/api/hr/workspace?companyId=' + id)).json())
            .data,
        qa.state.companyId
      );
      if (
        w.company.name !== qa.state.companyName ||
        w.membership.role !== actor.role
      )
        throw Error('QA role/company isolation failed');
      await p.getByRole('button', { name: 'AI 助手', exact: true }).click();
      await p
        .getByRole('dialog')
        .getByText('[QA model fixture]', { exact: false })
        .first()
        .waitFor();
    }
  qa.testCase = async (c) => {
    const p = qa.pages[c.role];
    let card, confirmed;
    try {
      if (await p.getByRole('dialog').count()) {
        const assistant = await p
          .getByRole('dialog')
          .getByRole('heading', { name: 'AI 助手', exact: true })
          .count();
        if (!assistant) {
          await p
            .getByRole('dialog')
            .getByRole('button', { name: 'Close', exact: true })
            .click();
          await p.getByRole('dialog').waitFor({ state: 'hidden' });
        }
      }
      if (!(await p.getByRole('dialog').count()))
        await p.getByRole('button', { name: 'AI 助手', exact: true }).click();
      card = p
        .getByRole('dialog')
        .locator('section')
        .filter({ has: p.getByText(c.label, { exact: true }) });
      await card.waitFor({ state: 'visible' });
      if ((await card.count()) !== 1)
        throw Error('Confirmation card not unique');
      await card.scrollIntoViewIfNeeded().catch(async (error) => {
        // A background query refresh can replace the card before scrolling.
        // Retry only this read step; never retry the confirmation click.
        if (!error.message.includes('Element is not attached')) throw error;
        await card.waitFor({ state: 'visible' });
        await card.scrollIntoViewIfNeeded();
      });
      for (const details of await card.locator('details').all())
        await details.evaluate((e) => (e.open = true));
      const values = (await card.locator('dd').allTextContents()).map((v) =>
        v.trim()
      );
      const expected = c.preview.fields.map((f) => f.value);
      if (JSON.stringify(values) !== JSON.stringify(expected))
        throw Error(
          'Preview value mismatch: ' + JSON.stringify({ values, expected })
        );
      const button = card.getByRole('button', {
        name: '确认执行',
        exact: true,
      });
      if (!(await button.isEnabled()))
        throw Error('Confirmation button disabled');
      await card.screenshot({
        path: outputDir + '/' + c.role + '-' + c.action + '-pending.png',
      });
      const response = p.waitForResponse(
        (r) =>
          r.url().endsWith('/api/hr/agent') &&
          r.request().method() === 'POST' &&
          r.request().postDataJSON()?.mode === 'confirm' &&
          r.request().postDataJSON().data.id === c.proposalId,
        { timeout: 15000 }
      );
      await button.click();
      const r = await response,
        body = await r.json();
      confirmed = body.data;
      if (r.status() !== 200 || body.data?.status !== 'completed')
        throw Error('Confirmation failed: ' + JSON.stringify(body));
      if (
        body.data.result.reference.type !== c.type ||
        body.data.result.id !== body.data.result.reference.id
      )
        throw Error('Wrong result source type/id');
      const link = card.getByRole('button', {
        name: c.type === 'onboarding' ? '继续建档核对' : '打开记录',
        exact: true,
      });
      await link.waitFor();
      if (
        await card
          .getByRole('button', { name: '确认执行', exact: true })
          .count()
      )
        throw Error('Completed card still confirms');
      await link.click();
      let destination;
      if (c.type === 'person') {
        await p
          .getByRole('heading', { name: c.personName, exact: true })
          .waitFor({ timeout: 10000 });
        destination = (await p.locator('main').innerText()).slice(0, 3500);
      } else if (['tag', 'member'].includes(c.type)) {
        if (c.type === 'member')
          await p
            .locator('main')
            .getByRole('row')
            .filter({ hasText: c.hint })
            .getByText(c.data.email, { exact: true })
            .waitFor({ timeout: 10000 });
        else
          await p
            .locator('main')
            .getByText(c.hint, { exact: true })
            .first()
            .waitFor({ timeout: 10000 });
        destination = (await p.locator('main').innerText()).slice(0, 6000);
      } else if (c.type === 'onboarding') {
        await p
          .getByRole('dialog')
          .getByRole('heading', { name: '建档向导', exact: true })
          .waitFor({ timeout: 10000 });
        const actual = await p
          .getByRole('dialog')
          .locator('input[name=fullName]')
          .inputValue();
        if (actual !== c.hint) throw Error('Wrong onboarding worker ' + actual);
        destination = {
          text: await p.getByRole('dialog').innerText(),
          fullName: actual,
          reviewBoxes: await p
            .getByRole('dialog')
            .locator('input[type=checkbox]')
            .evaluateAll((a) => a.map((x) => x.checked)),
        };
      } else {
        await p
          .getByRole('dialog')
          .getByText(c.hint, { exact: true })
          .first()
          .waitFor({ timeout: 10000 });
        destination = await p.getByRole('dialog').innerText();
      }
      await p.screenshot({
        path: outputDir + '/' + c.role + '-' + c.action + '-result.png',
        fullPage: false,
      });
      const out = {
        index: c.index,
        role: c.role,
        action: c.action,
        proposalId: c.proposalId,
        previewVerified: true,
        buttonClicked: true,
        httpStatus: r.status(),
        status: body.data.status,
        source: body.data.result.reference,
        sourceClicked: true,
        destination,
        confirmationRemoved: true,
      };
      qa.results.push(out);
      return { role: c.role, action: c.action, status: 'PASS', type: c.type };
    } catch (e) {
      const err = {
        index: c.index,
        role: c.role,
        action: c.action,
        error: e.message,
        businessStatus: confirmed?.status,
        result: confirmed?.result,
      };
      qa.errors.push(err);
      await p
        .screenshot({
          path: outputDir + '/' + c.role + '-' + c.action + '-error.png',
        })
        .catch(() => {});
      return { ...err, status: 'FAIL' };
    }
  };
  const completed = new Set([
      ...qa.results.map((r) => r.index),
      ...qa.errors
        .filter((e) => e.businessStatus === 'completed')
        .map((e) => e.index),
    ]),
    output = [];
  for (const c of qa.state.cases
    .filter((c) => !completed.has(c.index))
    .slice(0, 10))
    output.push(await qa.testCase(c));
  return { cases: output, passed: qa.results.length, errors: qa.errors };
};
