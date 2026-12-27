import { brandPath } from '@e2e/utils/app-chrome';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testPosts } from '../../fixtures/test-data.fixture';

test.use({ navigateOnSetup: false });
test('shows a long post title on desktop and phone', async ({
  authenticatedPage: page,
}, testInfo) => {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  const post = testPosts[0];
  const label = 'Winter collection launch for the new year';
  await page.route(`**/v1/posts/${post.id}**`, (route) =>
    route.fulfill({
      json: {
        data: {
          id: post.id,
          type: 'posts',
          attributes: {
            ...post,
            label,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        },
      },
    }),
  );
  const nav = page.getByRole('navigation', { name: 'Breadcrumb', exact: true });
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto(brandPath(`/publishing/posts/${post.id}`), {
    waitUntil: 'domcontentloaded',
    timeout: 120000,
  });
  const current = nav.locator('[aria-current="page"]');
  await expect(current).toContainText(label, { timeout: 45000 });
  await expect(nav.getByText('Winter collection launch …')).toBeVisible();
  await expect(page.locator('.ProseMirror').first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('post.png') });
  await current.hover();
  await expect(page.getByRole('tooltip', { name: label })).toBeVisible();
  await page.mouse.move(340, 360, { steps: 20 });
  await expect(page.getByRole('tooltip', { name: label })).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });

  await expect(current).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Posts' })).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('mobile.png') });
});

test('links the calendar to the named campaign', async ({
  authenticatedPage: page,
}, testInfo) => {
  await page.route('**/v1/campaigns/campaign-layout', (route) =>
    route.fulfill({
      json: {
        data: {
          id: 'campaign-layout',
          type: 'campaign',
          attributes: {
            brandId: 'brand-1',
            organizationId: 'org-1',
            name: 'Winter collection',
            status: 'draft',
            isDeleted: false,
            objective: 'Share a preview of the new collection.',
          },
        },
      },
    }),
  );
  const nav = page.getByRole('navigation', { name: 'Breadcrumb', exact: true });
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto(brandPath('/publishing/campaigns/campaign-layout/calendar'), {
    waitUntil: 'domcontentloaded',
    timeout: 120000,
  });
  await expect(
    nav.getByRole('link', { name: 'Winter collection' }),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.getByRole('button', { name: 'Today', exact: true }),
  ).toBeVisible({
    timeout: 30000,
  });
  await page.screenshot({ path: testInfo.outputPath('calendar.png') });
  await nav.getByRole('link', { name: 'Winter collection' }).click();
  await expect(nav.locator('[aria-current="page"]')).toHaveText(
    'Winter collection',
    { timeout: 30000 },
  );
  await expect(
    page
      .getByRole('heading', { name: 'Winter collection', exact: true })
      .last(),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('campaign.png') });
});
