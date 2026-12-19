import { expect, hrPath, test } from '../support/fixtures';

test('company admin lands on the HR workspace', async ({ as, suite }) => {
  const page = await as('admin');
  await page.goto(hrPath(suite));
  await expect(
    page.getByRole('heading', { name: '工作台', level: 1 })
  ).toBeVisible();
  await expect(
    page.getByRole('banner').getByText(suite.companyName)
  ).toBeVisible();
});
