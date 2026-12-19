// Public, anonymous surface: landing redirect, marketing/legal pages, blog,
// and the machine-readable text files (robots, sitemap, llms, ads).
import { E2E_ORIGIN } from '../support/env';
import { expect, test, trackPageErrors } from '../support/fixtures';

test.describe('public pages', () => {
  test('/ sends visitors to the workspace landing (English)', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/hr$/);
    await expect(
      page.getByRole('heading', { name: 'Every step, accounted for.' })
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/sign-in?callbackUrl=%2Fhr'
    );
    expect(errors).toEqual([]);
  });

  test('/zh landing is localised and links to sign-in', async ({ page }) => {
    const errors = trackPageErrors(page);
    const res = await page.goto('/zh');
    expect(res?.status()).toBe(200);
    await expect(page).toHaveURL(/\/zh\/hr$/);
    await expect(page.locator('html')).toHaveAttribute('lang', /^zh/);
    await expect(
      page.getByRole('heading', { name: '每一步，都有迹可循。', level: 1 })
    ).toBeVisible();
    await page.getByRole('link', { name: '登录', exact: true }).click();
    await expect(page).toHaveURL(/\/zh\/sign-in\?callbackUrl=%2Fhr/);
    await expect(page.getByText('邮箱或其他登录方式')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('pricing page lists plans and billing intervals', async ({ page }) => {
    const errors = trackPageErrors(page);
    const res = await page.goto('/zh/pricing');
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle('价格');
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: '价格', level: 2 })
    ).toBeVisible();
    for (const plan of ['入门版', '专业版', '企业版'])
      await expect(main.getByText(plan, { exact: true })).toBeVisible();
    await expect(main.getByText('$29')).toBeVisible();
    await main.getByRole('button', { name: '年付' }).click();
    await main.getByRole('button', { name: '买断' }).click();
    await main.getByRole('button', { name: '月付' }).click();
    await expect(main.getByText('$29')).toBeVisible();
    // Header and footer navigation.
    await expect(
      page.getByRole('banner').getByRole('link', { name: '博客' })
    ).toBeVisible();
    await expect(
      page.getByRole('contentinfo').getByRole('link', { name: '隐私政策' })
    ).toHaveAttribute('href', '/zh/privacy-policy');
    expect(errors).toEqual([]);
  });

  test('English pricing page renders without a locale prefix', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    const res = await page.goto('/pricing');
    expect(res?.status()).toBe(200);
    await expect(
      page.getByRole('main').getByRole('heading', { name: 'Pricing' })
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('blog index lists posts and opens an article', async ({ page }) => {
    const errors = trackPageErrors(page);
    const res = await page.goto('/zh/blog');
    expect(res?.status()).toBe(200);
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: '博客', level: 1 })
    ).toBeVisible();
    const cards = main.getByRole('link').filter({ has: page.locator('h3') });
    expect(await cards.count()).toBeGreaterThan(0);
    const firstTitle = (await cards.first().locator('h3').innerText()).trim();
    await cards.first().click();
    await expect(page).toHaveURL(/\/zh\/blog\/[^/]+$/);
    await expect(
      page
        .getByRole('main')
        .getByRole('article')
        .getByRole('heading', { name: firstTitle, level: 1 })
    ).toBeVisible();
    await page.getByRole('link', { name: '返回博客' }).click();
    await expect(page).toHaveURL(/\/zh\/blog$/);
    expect(errors).toEqual([]);
  });

  test('unknown blog slug is a 404, not a crash', async ({ page }) => {
    const errors = trackPageErrors(page);
    const res = await page.goto('/zh/blog/no-such-post-e2e');
    expect(res?.status()).toBe(404);
    expect(errors).toEqual([]);
  });

  for (const [path, title] of [
    ['/zh/privacy-policy', '隐私政策'],
    ['/zh/terms-of-service', '服务条款'],
  ] as const) {
    test(`${path} renders the legal document`, async ({ page }) => {
      const errors = trackPageErrors(page);
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page).toHaveTitle(title);
      const article = page.getByRole('article');
      await expect(
        article.getByRole('heading', { name: title, level: 1 })
      ).toBeVisible();
      expect(
        await article.getByRole('heading', { level: 2 }).count()
      ).toBeGreaterThan(3);
      await page.getByRole('link', { name: '返回首页' }).click();
      await expect(page).toHaveURL(/\/zh(\/hr)?$/);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('machine-readable files', () => {
  test('robots.txt allows crawling but hides private areas', async ({
    request,
  }) => {
    const res = await request.get('/robots.txt');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/plain');
    const body = await res.text();
    expect(body).toContain('User-Agent: *');
    for (const path of ['/admin', '/settings', '/api/'])
      expect(body).toContain(`Disallow: ${path}`);
    expect(body).toContain(`Sitemap: ${E2E_ORIGIN}/sitemap.xml`);
  });

  test('sitemap.xml is valid XML with localised alternates', async ({
    request,
    page,
  }) => {
    const res = await request.get('/sitemap.xml');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('xml');
    const xml = await res.text();
    expect(xml).toMatch(/^<\?xml/);
    // Parse it for real (a malformed sitemap fails DOMParser).
    const parsed = await page.evaluate((src) => {
      const doc = new DOMParser().parseFromString(src, 'application/xml');
      return {
        error: doc.getElementsByTagName('parsererror').length,
        locs: [...doc.getElementsByTagName('loc')].map((n) => n.textContent),
      };
    }, xml);
    expect(parsed.error).toBe(0);
    expect(parsed.locs).toContain(`${E2E_ORIGIN}/`);
    expect(parsed.locs).toContain(`${E2E_ORIGIN}/pricing`);
    expect(parsed.locs).toContain(`${E2E_ORIGIN}/blog`);
    expect(xml).toContain(`hreflang="zh" href="${E2E_ORIGIN}/zh/pricing"`);
    // Private areas never appear in the sitemap.
    expect(parsed.locs.some((l) => /\/(admin|settings|api)\b/.test(l!))).toBe(
      false
    );
  });

  test('llms.txt and llms-full.txt describe the site', async ({ request }) => {
    const res = await request.get('/llms.txt');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/plain');
    const body = await res.text();
    expect(body).toMatch(/^# WorkPass Hub/);
    expect(body).toContain(`[Pricing](${E2E_ORIGIN}/pricing)`);
    expect(body).toContain('## Blog Posts');
    const full = await request.get('/llms-full.txt');
    expect(full.status()).toBe(200);
    expect((await full.text()).length).toBeGreaterThan(body.length);
  });

  test('ads.txt is plain text and empty without an AdSense id', async ({
    request,
  }) => {
    const res = await request.get('/ads.txt');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/plain');
    const body = await res.text();
    // Either nothing configured, or a well-formed google.com line.
    expect(body === '' || /^google\.com, pub-\d+, DIRECT, /.test(body)).toBe(
      true
    );
  });

  test('public config exposes no secrets', async ({ request }) => {
    const res = await request.get('/api/config/public');
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(json.code).toBe(0);
    expect(json.data.app_name).toBe('WorkPass Hub');
    for (const key of Object.keys(json.data))
      expect(key).not.toMatch(/secret|api_key|private|token|smtp|webhook/i);
  });
});
