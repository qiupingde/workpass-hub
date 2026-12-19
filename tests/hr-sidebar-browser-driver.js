// Run with an authenticated synthetic browser page. Assign page.__qaSidebar =
// {base, companyId, routes, role}. Supply routes from registered HR routes,
// not a production account. This driver is inert until a browser harness runs it.
async (page) => {
  const qa = page.__qaSidebar;
  if (!qa?.base || !qa.companyId || !Array.isArray(qa.routes) || !qa.role)
    throw new Error('A synthetic authenticated sidebar fixture is required');
  const assert = (value, message) => {
    if (!value) throw new Error(message);
  };
  const findings = [];
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of qa.routes) {
    const url = new URL(route, qa.base);
    url.searchParams.set('companyId', qa.companyId);
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    const open = page.getByTestId('hr-sidebar-open');
    await open.waitFor({ state: 'visible', timeout: 30000 });
    await open.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible' });
    const nav = dialog.getByTestId('hr-sidebar-nav');
    await nav.waitFor({ state: 'visible' });
    const hrefs = await nav
      .locator('a[href]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
    for (const href of hrefs.filter(Boolean)) {
      const target = new URL(href, qa.base);
      if (
        /^\/(?:zh|bn|ms|th|hi|ta|my)\/hr(?:[-/]|$)/.test(target.pathname) ||
        /^\/hr(?:[-/]|$)/.test(target.pathname)
      )
        assert(
          target.searchParams.get('companyId') === qa.companyId,
          `${route}: navigation dropped or changed tenant in ${target.pathname}`
        );
    }
    if (qa.role === 'employee' || qa.role === 'foreman') {
      for (const privileged of ['/hr/bank-exports', '/hr/domains', '/hr/setup'])
        assert(
          !hrefs.some((href) =>
            new URL(href, qa.base).pathname.endsWith(privileged)
          ),
          `${route}: ${qa.role} unexpectedly sees ${privileged}`
        );
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert(
      await open.isVisible(),
      `${route}: mobile trigger not available after closing`
    );
    findings.push({ route, role: qa.role, mobileDrawer: 'passed' });
  }
  return { synthetic: true, findings };
};
