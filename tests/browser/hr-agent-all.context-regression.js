// Read-only regression after confirming the fixture matrix. No business writes.
async (page) => {
  const qa = page.__qaAll;
  if (!qa?.state || !qa.pages.hr || !qa.pages.admin)
    throw Error('Initialize QA matrix pages first');
  const { state, pages } = qa,
    results = [];
  const assert = {
    ok(condition, message = 'Unexpected source navigation') {
      if (!condition) throw Error(message);
    },
  };
  async function chat(p, title) {
    if (
      await p
        .getByRole('dialog')
        .isVisible()
        .catch(() => false)
    ) {
      await p.keyboard.press('Escape');
      await p.getByRole('dialog').waitFor({ state: 'hidden' });
    }
    await p.getByRole('button', { name: 'AI 助手', exact: true }).click();
    await p.getByRole('button', { name: '对话记录', exact: true }).click();
    await p
      .getByRole('dialog')
      .getByRole('button', { name: title, exact: true })
      .click();
  }
  const card = (p, c) =>
    p
      .getByRole('dialog')
      .locator('section')
      .filter({ has: p.getByText(c.label, { exact: true }) });
  for (const role of ['hr', 'admin']) {
    const p = pages[role],
      a = state.cases.find(
        (c) => c.role === role && c.action === 'person.tags.save'
      );
    const targets = state.cases.filter(
      (c) =>
        c.role === role &&
        ['timesheet', 'advance', 'payroll', 'allocation', 'payment'].includes(
          c.type
        )
    );
    for (const b of targets) {
      await chat(p, `QA BROWSER ${role} ${state.runId}`);
      await card(p, a)
        .getByRole('button', { name: '打开记录', exact: true })
        .click();
      await p
        .getByRole('heading', { name: a.personName, exact: true })
        .waitFor();
      const requests = [];
      const onRequest = (r) => {
        if (r.url().includes('/api/hr/workspace')) requests.push(r.url());
      };
      p.on('request', onRequest);
      await chat(p, `QA BROWSER ${role} ${state.runId}`);
      await card(p, b)
        .getByRole('button', { name: '打开记录', exact: true })
        .click();
      await p
        .getByRole('dialog')
        .getByText(b.hint, { exact: true })
        .first()
        .waitFor();
      assert.ok(
        !(await p.getByRole('dialog').innerText()).includes(
          '当前权限范围内无法查看此记录'
        )
      );
      for (const url of requests)
        assert.ok(
          !new URL(url).searchParams.get('personId'),
          'Source must not inherit dossier A filter'
        );
      await p.keyboard.press('Escape');
      await p.getByRole('dialog').waitFor({ state: 'hidden' });
      await p
        .getByRole('heading', { name: a.personName, exact: true })
        .waitFor();
      p.off('request', onRequest);
      results.push({
        role,
        action: b.action,
        from: a.personName,
        to: b.personName,
        preservedDossier: true,
      });
    }
  }
  return { result: 'PASS', count: results.length, results };
}
