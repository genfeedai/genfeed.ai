import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';

const FOLDERS = [
  { id: 'folder-pfp', label: 'PFP' },
  { id: 'folder-brand', label: 'Brand' },
];

test('Library bulk bar moves every selected asset into a folder, and back to All assets', async ({
  authenticatedPage: page,
}) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockLibraryData(page);

  // Registered after the shared mocks, so these win. Folders for the picker,
  // and a recorder for the per-asset PATCH that files an asset.
  await page.route(/\/folders(\?.*)?$/, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        data: FOLDERS.map(({ id, label }) => ({
          attributes: { isActive: true, label },
          id,
          type: 'folders',
        })),
        meta: { page: 1, pageSize: 10, totalCount: FOLDERS.length },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  const patches: Array<{ body: unknown; id: string }> = [];
  await page.route(/\/ingredients\/[^/?]+$/, async (route) => {
    const request = route.request();
    if (request.method() !== 'PATCH') {
      await route.fallback();
      return;
    }

    const id = new URL(request.url()).pathname.split('/').pop() ?? '';
    patches.push({ body: request.postDataJSON(), id });
    await route.fulfill({
      body: JSON.stringify({
        data: { attributes: {}, id, type: 'ingredients' },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await page.goto(`${brandPath(APP_ROUTES.LIBRARY.ASSETS)}?view=list`, {
    waitUntil: 'domcontentloaded',
  });

  await page
    .getByRole('checkbox', { exact: true, name: 'Select all rows' })
    .click();
  await expect(page.getByText('5 selected')).toBeVisible();

  // The bar offers Move beside Tag and Download.
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await page.getByRole('option', { name: 'PFP' }).click();

  await expect.poll(() => patches.length).toBe(5);
  expect(patches.map(({ body }) => body)).toEqual(
    Array(5).fill({ folderId: 'folder-pfp' }),
  );
  expect(new Set(patches.map(({ id }) => id)).size).toBe(5);

  // The selection is done with once the assets moved.
  await expect(page.getByText('5 selected')).toHaveCount(0);

  // Taking assets out of a folder is a null, not a missing field.
  patches.length = 0;
  await page
    .getByRole('checkbox', { exact: true, name: 'Select all rows' })
    .click();
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await page.getByRole('option', { name: 'All assets' }).click();

  await expect.poll(() => patches.length).toBe(5);
  expect(patches.map(({ body }) => body)).toEqual(
    Array(5).fill({ folderId: null }),
  );
});
