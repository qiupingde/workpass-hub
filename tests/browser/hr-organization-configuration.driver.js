import assert from 'node:assert/strict';

/** Fresh, synthetic loopback tenant only; the employee must already exist. */
export async function runOrganizationConfiguration(browser, fixture) {
  const { origin, companyId, personId, adminCookie, synthetic } = fixture;
  const base = new URL(origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(synthetic, true);
  assert.ok(companyId && personId);
  assert.match(personId, /^[a-zA-Z0-9-]+$/);
  const contexts = [];
  const open = async (cookie, path) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: 'en-US',
    });
    contexts.push(context);
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const url = new URL(path, base);
    url.searchParams.set('companyId', companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    return page;
  };
  const post = async (page, endpoint, action, click) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes(endpoint) &&
          r.request().method() === 'POST' &&
          r.request().postData()?.includes(`"${action}"`)
      ),
      click(),
    ]);
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  const checkSidebar = async (page) => {
    const nav = page.getByTestId('hr-sidebar-nav').first();
    await nav.waitFor({ state: 'visible' });
    const hrefs = await nav
      .locator('a[href]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
    const links = hrefs
      .filter(Boolean)
      .map((href) => new URL(href, base))
      .filter((url) => /^\/(?:zh\/)?hr(?:[-/]|$)/.test(url.pathname));
    assert.ok(links.length > 0);
    assert.ok(
      links.every((url) => url.searchParams.get('companyId') === companyId)
    );
  };
  try {
    const admin = await open(adminCookie, '/hr/setup');
    await checkSidebar(admin);
    const section = admin.locator('section').filter({
      has: admin.getByRole('heading', {
        name: 'Departments, positions and groups',
      }),
    });
    await section.waitFor();
    for (const [kind, name, translation] of [
      ['department', 'Synthetic Operations', '合成运营部'],
      ['position', 'Synthetic Engineer', '合成工程师'],
    ]) {
      const form = section.locator('form').filter({
        has: admin.getByRole('button', { name: 'Save organization unit' }),
      });
      await form.locator('select').first().selectOption(kind);
      await form.getByLabel('Name', { exact: true }).fill(name);
      await form.getByText('Name translations', { exact: true }).click();
      await form.getByLabel('简体中文').fill(translation);
      await post(
        admin,
        '/api/hr/tenant-templates',
        'organization.unit.save',
        () =>
          form.getByRole('button', { name: 'Save organization unit' }).click()
      );
      await section.getByRole('button', { name: new RegExp(name) }).waitFor();
    }
    await section
      .locator('label')
      .filter({ hasText: 'Person' })
      .locator('select')
      .selectOption(personId);
    const assignment = section.locator('form').filter({
      has: admin.getByRole('button', { name: 'Save employee organization' }),
    });
    await assignment
      .locator('label')
      .filter({ hasText: 'Department' })
      .locator('select')
      .selectOption({ label: 'Synthetic Operations' });
    await assignment
      .locator('label')
      .filter({ hasText: 'Position' })
      .locator('select')
      .selectOption({ label: 'Synthetic Engineer' });
    await post(
      admin,
      '/api/hr/tenant-templates',
      'organization.person.save',
      () =>
        assignment
          .getByRole('button', { name: 'Save employee organization' })
          .click()
    );
    await assignment.getByRole('status').waitFor();
    const chinese = new URL('/zh/hr/setup', base);
    chinese.searchParams.set('companyId', companyId);
    await admin.goto(chinese.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    await checkSidebar(admin);
    await admin.getByRole('button', { name: /合成运营部/ }).waitFor();
    await admin.getByRole('button', { name: /合成工程师/ }).waitFor();
    const zhSection = admin
      .locator('section')
      .filter({ has: admin.getByRole('button', { name: /合成运营部/ }) });
    await zhSection
      .locator('select')
      .filter({ has: admin.locator(`option[value="${personId}"]`) })
      .selectOption(personId);
    const zhPerson = zhSection
      .locator('form')
      .filter({ has: admin.locator('option', { hasText: '合成运营部' }) });
    assert.equal(
      await zhPerson
        .locator('select')
        .nth(0)
        .locator('option:checked')
        .innerText(),
      '合成运营部'
    );
    assert.equal(
      await zhPerson
        .locator('select')
        .nth(1)
        .locator('option:checked')
        .innerText(),
      '合成工程师'
    );
    return { units: 'passed', translations: 'passed', assignment: 'passed' };
  } finally {
    for (const context of contexts) await context.close();
  }
}
