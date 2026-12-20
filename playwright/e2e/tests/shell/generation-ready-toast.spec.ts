import { ActionOrigin, ActivityKey } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath, openMainMenu } from '../../utils/app-chrome';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * A generation started elsewhere (here: over MCP) finishes while the app is
 * open. The picture toast carries the result, the Library rail icon gets a dot,
 * and opening the Library's assets clears the dot.
 *
 * Auth and every API call are mocked; the activities feed flips from
 * processing to finished on the second read.
 */

const USER_ID = 'mock-user-id-e2e-test';
const ORGANIZATION_ID = 'mock-org-id-e2e-test';

function activity(key: ActivityKey, updatedAt: string) {
  return {
    attributes: {
      brandId: 'brand-1',
      createdAt: '2026-09-09T10:00:00.000Z',
      entityId: 'image-e2e-1',
      entityModel: 'Ingredient',
      isRead: false,
      key,
      organizationId: ORGANIZATION_ID,
      origin: ActionOrigin.MCP,
      source: 'image-generate',
      updatedAt,
      userId: USER_ID,
      value: '',
    },
    id: 'activity-e2e-1',
    relationships: {
      ingredient: { data: { id: 'image-e2e-1', type: 'ingredient' } },
    },
    type: 'activities',
  };
}

/** The signed URL the API puts on the populated ingredient. */
const INGREDIENT = {
  attributes: {
    category: 'IMAGE',
    ingredientUrl:
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  },
  id: 'image-e2e-1',
  type: 'ingredient',
};

test.describe('Shell — generation ready toast', () => {
  test.setTimeout(120_000);

  test('shows the picture toast and a Library dot until the assets open', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 800, width: 1440 });
    let isFinished = false;
    await page.route('**/activities**', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const row = isFinished
        ? activity(ActivityKey.IMAGE_GENERATED, new Date().toISOString())
        : activity(ActivityKey.IMAGE_PROCESSING, '2026-09-09T10:00:00.000Z');
      await route.fulfill({
        contentType: 'application/json',
        json: {
          data: [row],
          included: [INGREDIENT],
          meta: { page: 1, pageSize: 50, totalCount: 1 },
        },
      });
    });

    const firstRead = page.waitForResponse((response) =>
      response.url().includes('/activities'),
    );
    await assertRouteRenders(page, brandPath(APP_ROUTES.WORKSPACE.OVERVIEW));
    // A finished generation adds its news to the Library row's name.
    await openMainMenu(page);
    const library = page.getByTestId('app-sidebar-page-library');
    await expect(library).toHaveAccessibleName('Library');

    // The running generation is the baseline; its finish is the news.
    await firstRead;
    isFinished = true;
    // The feed is re-read on the reconcile timer while a generation runs.
    const toast = page.getByTestId('generation-ready-toast');
    await expect(toast).toBeVisible({ timeout: 40_000 });
    await expect(toast).toContainText('Image ready');
    await expect(toast).toContainText('Started over MCP');
    await expect(toast.getByRole('button', { name: 'Open' })).toBeVisible();
    await expect(library).toHaveAccessibleName(/^Library, .+/);

    await toast.getByRole('button', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/library\/assets/);
    await openMainMenu(page);
    await expect(library).toHaveAccessibleName('Library');
  });
});
